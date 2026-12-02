use crate::Shared;
use base64::{Engine, engine::general_purpose::STANDARD};
use idevice::{
    remote_pairing::{
        RemotePairingClient, RpPairingFile, RpPairingSocket, connect_tls_psk_tunnel_native,
    },
    rsd::RsdHandshake,
    tcp::adapter::Adapter,
    utils::installation::install_package_with_callback_rsd,
};
use serde::Deserialize;
use serde_json::json;
use std::{
    net::{IpAddr, SocketAddr},
    path::PathBuf,
    time::Duration,
};
use tokio::{net::TcpStream, time::timeout};
use zeroize::Zeroizing;

#[derive(Deserialize)]
pub struct Install {
    route: SocketAddr,
    pairing: Zeroizing<String>,
    ipa: PathBuf,
}

impl Install {
    pub fn valid(&self) -> bool {
        let IpAddr::V4(address) = self.route.ip() else {
            return false;
        };
        address.is_private() && self.route.port() == 49152 && self.pairing.len() <= 16384
    }
}

pub async fn run(request: Install, state: Shared) -> Result<(), &'static str> {
    let pairing = Zeroizing::new(
        STANDARD
            .decode(request.pairing.as_bytes())
            .map_err(|_| "install-pairing")?,
    );
    let mut pairing = RpPairingFile::from_bytes(&pairing).map_err(|_| "install-pairing")?;

    // Use the existing pairing only. This flow never initiates a new pairing
    // or forwards the record to the route that carries the encrypted bytes.
    let (mut adapter, mut handshake) = timeout(Duration::from_secs(12), async {
        let stream = timeout(Duration::from_secs(4), TcpStream::connect(request.route))
            .await
            .map_err(|_| "install-connect")?
            .map_err(|_| "install-connect")?;
        let mut client =
            RemotePairingClient::new(RpPairingSocket::new(stream), "Disposabl");
        client
            .attempt_pair_verify()
            .await
            .map_err(|_| "install-pairing")?;
        client
            .validate_pairing(&mut pairing)
            .await
            .map_err(|_| "install-pairing")?;
        let port = client
            .create_tcp_listener()
            .await
            .map_err(|_| "install-tunnel")?;
        let stream = TcpStream::connect(SocketAddr::new(request.route.ip(), port))
            .await
            .map_err(|_| "install-tunnel")?;
        let tunnel = connect_tls_psk_tunnel_native(stream, client.encryption_key())
            .await
            .map_err(|_| "install-tunnel")?;
        let source: IpAddr = tunnel
            .info
            .client_address
            .parse()
            .map_err(|_| "install-tunnel")?;
        let destination: IpAddr = tunnel
            .info
            .server_address
            .parse()
            .map_err(|_| "install-tunnel")?;
        let port = tunnel.info.server_rsd_port;
        let mut adapter =
            Adapter::new(Box::new(tunnel.into_inner()), source, destination).to_async_handle();
        let service = adapter.connect(port).await.map_err(|_| "install-tunnel")?;
        let handshake = RsdHandshake::new(service)
            .await
            .map_err(|_| "install-tunnel")?;
        Ok::<_, &'static str>((adapter, handshake))
    })
    .await
    .map_err(|_| "install-tunnel")??;

    *state.lock().unwrap() = json!({ "phase": "installing", "percent": 0 });
    install_package_with_callback_rsd(
        &mut adapter,
        &mut handshake,
        request.ipa,
        None,
        |(percent, state): (u64, Shared)| async move {
            *state.lock().unwrap() = json!({ "phase": "installing", "percent": percent.min(100) });
        },
        state,
    )
    .await
    .map_err(|_| "install-failed")
}
