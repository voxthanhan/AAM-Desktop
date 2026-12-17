use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use serde_json::Value;
use std::{env, fs, path::PathBuf};

#[test]
#[ignore = "Run after a signed build with AAM_SIGNED_RELEASE_DIR set"]
fn release_manifest_and_installer_match_the_embedded_key_and_version() {
    let directory = PathBuf::from(env::var_os("AAM_SIGNED_RELEASE_DIR").unwrap());
    let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let manifest: Value =
        serde_json::from_slice(&fs::read(directory.join("latest.json")).unwrap()).unwrap();
    let version = manifest["version"].as_str().unwrap();
    assert_eq!(config["version"], version);
    assert_eq!(config["plugins"]["updater"]["requireSignedVersion"], true);
    let asset = format!("aam-desktop_{version}_x64-setup.exe");
    let platform = &manifest["platforms"]["windows-x86_64"];
    assert_eq!(
        platform["url"],
        format!("https://github.com/voxthanhan/AAM-Desktop/releases/download/v{version}/{asset}")
    );
    let base64_signature = fs::read_to_string(directory.join(format!("{asset}.sig"))).unwrap();
    assert_eq!(platform["signature"], base64_signature.trim());
    let signature = Signature::decode(&decode(base64_signature.trim())).unwrap();
    let public_key = PublicKey::decode(&decode(
        config["plugins"]["updater"]["pubkey"].as_str().unwrap(),
    ))
    .unwrap();
    let mut installer = fs::read(directory.join(asset)).unwrap();
    public_key.verify(&installer, &signature, true).unwrap();
    let signed_version = signature
        .trusted_comment()
        .split('\t')
        .find_map(|field| field.strip_prefix("version:"));
    assert_eq!(signed_version, Some(version));
    installer[0] ^= 1;
    assert!(public_key.verify(&installer, &signature, true).is_err());
}

fn decode(value: &str) -> String {
    String::from_utf8(STANDARD.decode(value).unwrap()).unwrap()
}
