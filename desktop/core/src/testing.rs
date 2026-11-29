//! A tiny HTTP server for tests: answers each connection with the next canned reply and keeps
//! what was asked, so the API client can be tested without a Kith server. Test builds only.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

pub enum Canned {
    /// A full raw HTTP response.
    Raw(String),
    /// Close the connection without answering (a network blip).
    Drop,
}

impl Canned {
    pub fn json(status: u16, body: &str) -> Canned {
        Canned::Raw(format!("HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()))
    }
    pub fn status(status: u16) -> Canned {
        Canned::Raw(format!("HTTP/1.1 {status} X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"))
    }
}

pub struct TestServer {
    port: u16,
    seen: Arc<Mutex<Vec<String>>>,
}

impl TestServer {
    pub fn start(replies: Vec<Canned>) -> TestServer {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let s2 = seen.clone();
        std::thread::spawn(move || {
            for reply in replies {
                let Ok((mut c, _)) = l.accept() else { return };
                let req = read_request(&mut c);
                s2.lock().unwrap().push(req);
                if let Canned::Raw(r) = reply {
                    let _ = c.write_all(r.as_bytes());
                }
            }
        });
        TestServer { port, seen }
    }
    pub fn url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }
    pub fn requests(&self) -> Vec<String> {
        self.seen.lock().unwrap().clone()
    }
}

fn read_request(c: &mut std::net::TcpStream) -> String {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        let n = c.read(&mut chunk).unwrap_or(0);
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        let text = String::from_utf8_lossy(&buf).to_string();
        if let Some(end) = text.find("\r\n\r\n") {
            let len = text[..end]
                .lines()
                .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                .unwrap_or(0);
            if buf.len() >= end + 4 + len {
                break;
            }
        }
    }
    String::from_utf8_lossy(&buf).to_string()
}
