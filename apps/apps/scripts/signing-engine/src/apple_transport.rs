use std::{sync::Arc, time::Duration};

use async_trait::async_trait;
use http::Extensions;
use isideload::{SideloadError, auth::grandslam::GrandSlam};
use reqwest::{
    Method, Request, Response, StatusCode,
    header::{CONTENT_TYPE, HeaderValue, RETRY_AFTER},
};
use reqwest_middleware::{ClientBuilder, Middleware, Next, Result};
use rootcause::Report;

pub fn configure(apple: &mut Arc<GrandSlam>) -> std::result::Result<(), &'static str> {
    let apple = Arc::get_mut(apple).ok_or("apple-service")?;
    apple.client = ClientBuilder::from_client(apple.client.clone())
        .with(AppleTransport)
        .build();
    Ok(())
}

struct AppleTransport;

impl AppleTransport {
    fn is_grandslam_post(request: &Request) -> bool {
        request.method() == Method::POST
            && request.url().scheme() == "https"
            && matches!(
                request.url().host_str(),
                Some("gsa.apple.com" | "gsd.apple.com")
            )
            && request.url().path().trim_end_matches('/') == "/grandslam/GsService2"
    }

    fn is_token_exchange(request: &Request) -> bool {
        let body = request.body().and_then(reqwest::Body::as_bytes);
        let plist: Option<plist::Dictionary> = body.and_then(|body| plist::from_bytes(body).ok());
        plist
            .as_ref()
            .and_then(|plist| plist.get("Request"))
            .and_then(plist::Value::as_dictionary)
            .and_then(|request| request.get("o"))
            .and_then(plist::Value::as_string)
            == Some("apptokens")
    }

    fn delay(
        status: StatusCode,
        retry_after: Option<&HeaderValue>,
        attempt: u32,
    ) -> Option<Duration> {
        if attempt >= 2 || !matches!(status.as_u16(), 502..=504) {
            return None;
        }
        let seconds = match retry_after {
            Some(value) => value.to_str().ok()?.parse::<u64>().ok()?,
            None => 0,
        };
        (seconds <= 15).then(|| Duration::from_secs(seconds.max(2 << attempt)))
    }
}

#[async_trait]
impl Middleware for AppleTransport {
    async fn handle(
        &self,
        mut request: Request,
        extensions: &mut Extensions,
        next: Next<'_>,
    ) -> Result<Response> {
        let token_exchange = Self::is_grandslam_post(&request) && Self::is_token_exchange(&request);
        if !Self::is_grandslam_post(&request) {
            return next.run(request, extensions).await;
        }

        // Apple accepts this XML media type on both auth hosts.
        request
            .headers_mut()
            .insert(CONTENT_TYPE, HeaderValue::from_static("text/xml"));
        if !token_exchange {
            return next.run(request, extensions).await;
        }

        for attempt in 0..2 {
            let Some(retryable) = request.try_clone() else {
                break;
            };
            let response = next.clone().run(retryable, extensions).await?;
            let Some(delay) = Self::delay(
                response.status(),
                response.headers().get(RETRY_AFTER),
                attempt,
            ) else {
                return Ok(response);
            };
            drop(response);
            tokio::time::sleep(delay).await;
        }
        next.run(request, extensions).await
    }
}

/// Expose protocol codes only. An upstream error can carry a credential or
/// response payload in its context, so the report itself stays off the UI.
pub fn token_diagnostic(report: &Report) -> Option<(&'static str, i64)> {
    report.iter_reports().find_map(|cause| {
        if let Some(
            SideloadError::AuthWithMessage(code, _) | SideloadError::DeveloperError(code, _),
        ) = cause.downcast_current_context::<SideloadError>()
        {
            return Some(("Apple", *code));
        }
        let error = cause.downcast_current_context::<reqwest::Error>()?;
        let status = error.status()?;
        let host = error.url()?.host_str()?;
        if matches!(
            host,
            "gsa.apple.com" | "gsd.apple.com" | "developerservices2.apple.com"
        ) {
            Some(("Apple HTTP", i64::from(status.as_u16())))
        } else {
            Some(("Anisette HTTP", i64::from(status.as_u16())))
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_only_the_apple_token_exchange() {
        fn request(url: &str, operation: &str) -> Request {
            let mut request = Request::new(Method::POST, url.parse().unwrap());
            let mut request_body = plist::Dictionary::new();
            request_body.insert("o".into(), plist::Value::String(operation.into()));
            let mut payload = plist::Dictionary::new();
            payload.insert("Request".into(), plist::Value::Dictionary(request_body));
            let mut bytes = Vec::new();
            plist::to_writer_xml(&mut bytes, &payload).unwrap();
            *request.body_mut() = Some(bytes.into());
            request
        }

        let token = request("https://gsa.apple.com/grandslam/GsService2", "apptokens");
        assert!(AppleTransport::is_grandslam_post(&token));
        assert!(AppleTransport::is_token_exchange(&token));

        let password_proof = request("https://gsa.apple.com/grandslam/GsService2", "complete");
        assert!(!AppleTransport::is_token_exchange(&password_proof));

        let other = request("https://example.invalid/grandslam/GsService2", "apptokens");
        assert!(!AppleTransport::is_grandslam_post(&other));
    }

    #[test]
    fn retries_only_temporary_server_responses_and_respects_retry_after() {
        assert_eq!(
            AppleTransport::delay(StatusCode::SERVICE_UNAVAILABLE, None, 0),
            Some(Duration::from_secs(2))
        );
        assert_eq!(
            AppleTransport::delay(
                StatusCode::BAD_GATEWAY,
                Some(&HeaderValue::from_static("8")),
                1
            ),
            Some(Duration::from_secs(8))
        );
        assert_eq!(
            AppleTransport::delay(
                StatusCode::GATEWAY_TIMEOUT,
                Some(&HeaderValue::from_static("60")),
                0
            ),
            None
        );
        assert_eq!(
            AppleTransport::delay(StatusCode::TOO_MANY_REQUESTS, None, 0),
            None
        );
        assert_eq!(AppleTransport::delay(StatusCode::FORBIDDEN, None, 0), None);
        assert_eq!(
            AppleTransport::delay(StatusCode::SERVICE_UNAVAILABLE, None, 2),
            None
        );
    }
}
