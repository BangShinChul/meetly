use std::net::TcpStream;
use std::time::Duration;

/// Check network connectivity by attempting TCP connections to well-known hosts.
pub fn check_online() -> bool {
    let targets = [
        ("8.8.8.8", 53),        // Google DNS
        ("1.1.1.1", 53),        // Cloudflare DNS
        ("208.67.222.222", 53), // OpenDNS
    ];
    targets.iter().any(|(host, port)| {
        TcpStream::connect_timeout(
            &format!("{host}:{port}").parse().unwrap(),
            Duration::from_secs(2),
        )
        .is_ok()
    })
}
