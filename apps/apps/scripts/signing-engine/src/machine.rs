use std::sync::Arc;

use base64::{Engine, engine::general_purpose::STANDARD};
use futures_util::{SinkExt, StreamExt};
use isideload::{
    anisette::{
        AnisetteClientInfo, AnisetteDataResponse, AnisetteProvider,
        remote_v3::{ANISETTE_STATE_KEY, RemoteV3AnisetteProvider},
    },
    auth::grandslam::GrandSlam,
    util::{plist::PlistDataExtract, storage::SideloadingStorage},
};
use reqwest::header::{HeaderMap, HeaderValue};
use rootcause::prelude::*;
use serde::Deserialize;
use serde_json::json;
use tokio_tungstenite::{connect_async, tungstenite::Message};
use zeroize::Zeroizing;

pub struct MachineProvider {
    endpoint: String,
    storage: Box<dyn SideloadingStorage>,
    inner: RemoteV3AnisetteProvider,
}

#[derive(Deserialize)]
#[serde(tag = "result")]
enum ProvisioningMessage {
    GiveIdentifier,
    GiveStartProvisioningData,
    GiveEndProvisioningData {
        cpim: String,
    },
    ProvisioningSuccess {
        adi_pb: String,
    },
    #[serde(other)]
    Failure,
}

impl MachineProvider {
    pub fn new(endpoint: &str, storage: Box<dyn SideloadingStorage>) -> Result<Self, Report> {
        let mut inner = RemoteV3AnisetteProvider::new(
            endpoint,
            Box::new(isideload::util::storage::InMemoryStorage::new()),
            "0".into(),
        )?;
        if let Some(saved) = storage.retrieve_data(ANISETTE_STATE_KEY)? {
            inner.state = plist::from_bytes(&Zeroizing::new(saved)).ok();
        }
        Ok(Self {
            endpoint: endpoint.into(),
            storage,
            inner,
        })
    }
}

#[async_trait::async_trait]
impl AnisetteProvider for MachineProvider {
    async fn get_client_info(&self) -> Result<AnisetteClientInfo, Report> {
        let mut info = self.inner.get_client_info().await?;
        if !info.client_info.contains("<macOS;") && !info.client_info.contains("<Mac OS X;") {
            bail!("The private signing provider did not advertise a Mac backend");
        }
        // Use the provider's own identity throughout, with Apple's accepted OS spelling.
        info.client_info = info.client_info.replace("<macOS;", "<Mac OS X;");
        Ok(info)
    }

    async fn get_anisette_data(&self) -> Result<AnisetteDataResponse, Report> {
        self.inner.get_anisette_data().await
    }

    async fn resync(&self, sim: &str) -> Result<AnisetteDataResponse, Report> {
        self.inner.resync(sim).await
    }

    async fn provision(&mut self, apple: &Arc<GrandSlam>, reset: bool) -> Result<(), Report> {
        if !reset
            && self
                .inner
                .state
                .as_ref()
                .is_some_and(|state| state.is_provisioned())
        {
            return Ok(());
        }
        // Keep the upstream V3 state format, including its generated identifier.
        let prior = self.inner.state.replace(Default::default());
        let mut candidate = std::mem::replace(&mut self.inner.state, prior)
            .expect("the new state was just initialized");

        let endpoint = self.endpoint.replacen("http", "ws", 1);
        let (mut socket, _) = connect_async(format!("{endpoint}/v3/provisioning_session"))
            .await
            .context("Couldn’t connect to the provisioning socket")?;
        let mut headers = HeaderMap::new();
        let local_user_id: String = candidate
            .get_md_lu()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        headers.insert("x-apple-i-md-lu", HeaderValue::from_str(&local_user_id)?);
        headers.insert(
            "x-mme-device-id",
            HeaderValue::from_str(&candidate.get_device_id())?,
        );

        while let Some(message) = socket.next().await {
            let Message::Text(message) = message? else {
                continue;
            };
            let response = match serde_json::from_str::<ProvisioningMessage>(&message)? {
                ProvisioningMessage::GiveIdentifier => json!({
                    "identifier": STANDARD.encode(candidate.keychain_identifier),
                }),
                ProvisioningMessage::GiveStartProvisioningData => {
                    let response =
                        provisioning_request(apple, "midStartProvisioning", None, &headers).await?;
                    json!({ "spim": response.get_str("spim")? })
                }
                ProvisioningMessage::GiveEndProvisioningData { cpim } => {
                    let response =
                        provisioning_request(apple, "midFinishProvisioning", Some(cpim), &headers)
                            .await?;
                    json!({
                        "ptm": response.get_str("ptm")?,
                        "tk": response.get_str("tk")?,
                        "X-Apple-I-MD-RINFO": routing_info(&response)?,
                    })
                }
                ProvisioningMessage::ProvisioningSuccess { adi_pb } => {
                    candidate.adi_pb = Some(STANDARD.decode(adi_pb)?);
                    let mut record = Zeroizing::new(Vec::new());
                    plist::to_writer_binary(&mut *record, &candidate)?;
                    self.storage.store_data(ANISETTE_STATE_KEY, &record)?;
                    self.inner.state = Some(candidate);
                    return Ok(());
                }
                ProvisioningMessage::Failure => bail!("The machine provider rejected provisioning"),
            };
            socket
                .send(Message::Text(response.to_string().into()))
                .await?;
        }
        bail!("The machine provider ended provisioning early")
    }
}

async fn provisioning_request(
    apple: &GrandSlam,
    operation: &str,
    cpim: Option<String>,
    headers: &HeaderMap,
) -> Result<plist::Dictionary, Report> {
    let mut request = plist::Dictionary::new();
    if let Some(cpim) = cpim {
        request.insert("cpim".into(), cpim.into());
    }
    let envelope = [
        (
            "Header".to_owned(),
            plist::Value::Dictionary(plist::Dictionary::new()),
        ),
        ("Request".to_owned(), plist::Value::Dictionary(request)),
    ]
    .into_iter()
    .collect();
    let mut headers = headers.clone();
    headers.insert(
        reqwest::header::CONTENT_TYPE,
        HeaderValue::from_static("text/xml"),
    );
    Ok(apple
        .plist_request(&apple.get_url(operation)?, &envelope, Some(headers), None)
        .await
        .context_with(|| format!("Apple failed {operation}"))?)
}

fn routing_info(response: &plist::Dictionary) -> Result<u64, Report> {
    response
        .get("X-Apple-I-MD-RINFO")
        .and_then(|value| {
            value
                .as_unsigned_integer()
                .or_else(|| value.as_string()?.parse().ok())
        })
        .filter(|value| *value != 0)
        .ok_or_else(|| report!("Apple returned no valid machine routing information"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forwards_apple_machine_routing_as_a_positive_integer() {
        for (value, expected) in [
            (plist::Value::String("17106176".into()), Some(17106176)),
            (plist::Value::Integer(84215040u64.into()), Some(84215040)),
            (plist::Value::String("0".into()), None),
            (plist::Value::String("invalid".into()), None),
        ] {
            let response = [("X-Apple-I-MD-RINFO".to_owned(), value)]
                .into_iter()
                .collect();
            assert_eq!(routing_info(&response).ok(), expected);
        }
        assert!(routing_info(&plist::Dictionary::new()).is_err());
    }
}
