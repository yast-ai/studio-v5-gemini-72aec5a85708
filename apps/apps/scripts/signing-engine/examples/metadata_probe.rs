use install_lab_signing::machine::MachineProvider;
use isideload::{
    anisette::{AnisetteDataResponse, AnisetteProvider},
    auth::{
        apple_account::{AppleAccount, TwoFactorCallbackResponse},
        grandslam::GrandSlam,
    },
    util::storage::InMemoryStorage,
};
use std::{sync::Arc, time::Duration};

#[path = "../src/apple_transport.rs"]
mod apple_transport;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut arguments = std::env::args().skip(1);
    let argument = arguments
        .next()
        .expect("Private metadata URL or --url-file");
    let url = if argument == "--url-file" {
        std::fs::read_to_string(arguments.next().expect("Metadata URL file"))
            .expect("Read private metadata URL")
    } else {
        argument
    };
    let mut provider = MachineProvider::new(
        url.trim().trim_end_matches('/'),
        Box::new(InMemoryStorage::new()),
    )
    .unwrap();
    let check_sign_in = arguments.next().as_deref() == Some("--synthetic-sign-in");
    let result = tokio::time::timeout(Duration::from_secs(30), async {
        let info = provider.get_client_info().await?;
        println!("Metadata endpoint accepted the request");
        let apple = Arc::new(GrandSlam::new(info, false, None).await?);
        println!("Apple returned its provisioning endpoints");
        provider.provision(&apple, true).await?;
        if !matches!(
            provider.get_anisette_data().await?,
            AnisetteDataResponse::Data(_)
        ) {
            return Err(rootcause::report!("Missing provisioned machine headers"));
        }
        println!("Apple accepted the fresh machine and the private provider returned headers");
        if check_sign_in {
            let mut account = AppleAccount::builder("install-lab-preflight@example.invalid")
                .anisette_provider(provider)
                .err_429_retries(None)
                .build()
                .await?;
            apple_transport::configure(&mut account.grandslam_client)
                .map_err(|_| rootcause::report!("Couldn’t configure the Apple client"))?;
            let error = account
                .login("synthetic-test-only", |_| async {
                    Ok(TwoFactorCallbackResponse::Abort)
                })
                .await
                .expect_err("The synthetic account must be rejected");
            let (kind, code) = apple_transport::token_diagnostic(&error)
                .ok_or_else(|| rootcause::report!("No readable synthetic sign-in response"))?;
            println!("{kind} code for the nonexistent account: {code}");
            if code != -20970 && code != -22406 {
                return Err(rootcause::report!(
                    "Apple didn’t reach the expected account check"
                ));
            }
        }
        Ok::<(), rootcause::Report>(())
    })
    .await;
    match result {
        Ok(Ok(())) => {}
        Ok(Err(error)) => {
            let detail = format!("{error:?}");
            for (pattern, message) in [
                ("-29003", "Apple rejected machine provisioning (-29003)"),
                ("-29004", "Apple rejected machine provisioning (-29004)"),
                ("503", "Apple returned HTTP 503 during provisioning"),
                (
                    "Apple failed midFinishProvisioning",
                    "Apple failed to finish provisioning",
                ),
                (
                    "Couldn’t connect to the provisioning socket",
                    "Could not connect to the private provisioning socket",
                ),
                (
                    "Failed to fetch URL Bag",
                    "Could not fetch Apple's provisioning endpoints",
                ),
                (
                    "Start provisioning response missing spim",
                    "Apple returned no machine provisioning challenge",
                ),
                (
                    "End provisioning response missing ptm",
                    "Apple returned no machine provisioning token",
                ),
            ] {
                if detail.contains(pattern) {
                    eprintln!("{message}");
                    std::process::exit(1);
                }
            }
            eprintln!("Machine provisioning failed");
            std::process::exit(1);
        }
        Err(_) => {
            eprintln!("Machine provisioning timed out");
            std::process::exit(1);
        }
    }
}
