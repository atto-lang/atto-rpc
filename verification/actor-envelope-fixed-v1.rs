// Candidate fixed-envelope codec. No auth, transport or digest verification.
const HEADER: usize = 152;
const MAX_PAYLOAD: usize = 65536;
#[derive(Debug, PartialEq, Eq)]
struct Envelope<'a> { ids: [u64; 13], digest: [u8; 32], payload: &'a [u8] }
#[derive(Debug, PartialEq, Eq)]
enum Error { Header, Version, Limit, Identity, Length, Allocation }
fn preflight(b: &[u8]) -> Result<usize, Error> {
    let h = b.get(..HEADER).ok_or(Error::Header)?;
    if h[..8] != *b"ATTO\x01\x01\0\0" { return Err(Error::Version); }
    if h[148..152] != [0;4] { return Err(Error::Version); }
    let n = u32::from_be_bytes(h[144..148].try_into().unwrap());
    if n > MAX_PAYLOAD as u32 { return Err(Error::Limit); }
    for id in h[8..112].chunks_exact(8) {
        if id == [0;8] { return Err(Error::Identity); }
    }
    HEADER.checked_add(n as usize).ok_or(Error::Limit)
}
fn decode(b: &[u8]) -> Result<Envelope<'_>, Error> {
    if preflight(b)? != b.len() { return Err(Error::Length); }
    let mut ids = [0;13];
    for (slot, bytes) in ids.iter_mut().zip(b[8..112].chunks_exact(8)) {
        *slot = u64::from_be_bytes(bytes.try_into().unwrap());
    }
    Ok(Envelope { ids, digest: b[112..144].try_into().unwrap(), payload: &b[HEADER..] })
}
fn encode(e: &Envelope<'_>) -> Result<Vec<u8>, Error> {
    if e.ids.contains(&0) { return Err(Error::Identity); }
    if e.payload.len() > MAX_PAYLOAD { return Err(Error::Limit); }
    let n = HEADER.checked_add(e.payload.len()).ok_or(Error::Limit)?;
    let mut b = Vec::new();
    b.try_reserve_exact(n).map_err(|_| Error::Allocation)?;
    b.extend_from_slice(b"ATTO\x01\x01\0\0");
    for id in e.ids { b.extend_from_slice(&id.to_be_bytes()); }
    b.extend_from_slice(&e.digest);
    b.extend_from_slice(&(e.payload.len() as u32).to_be_bytes());
    b.extend_from_slice(&[0;4]);
    b.extend_from_slice(e.payload);
    Ok(b)
}
fn main() {
    let ids = std::array::from_fn(|i| i as u64+1);
    let digest = std::array::from_fn(|i| i as u8);
    let fixture = Envelope { ids, digest, payload: &[0,127,255] };
    let b = encode(&fixture).unwrap();
    let hex = b.iter().map(|x| format!("{x:02x}")).collect::<Vec<_>>().join("");
    let mut positive = 0;
    let mut negative = 0;
    for n in [0,1,3,255,256,65535,65536] {
        for id in [1,256,9007199254740993,u64::MAX] {
            let p: Vec<u8> = (0..n).map(|i| (i % 256) as u8).collect();
            let mut ids = ids;
            ids[3] = id;
            let e = Envelope { ids, digest, payload: &p };
            let frame = encode(&e).unwrap();
            let d = decode(&frame).unwrap();
            assert_eq!(e,d);
            assert_eq!(encode(&d).unwrap(),frame);
            assert_eq!(preflight(&frame[..HEADER]).unwrap(),frame.len());
            assert_eq!(d.payload.as_ptr(),frame[HEADER..].as_ptr());
            positive += 1;
        }
    }
    for n in 0..b.len() { assert!(decode(&b[..n]).is_err()); negative+=1; }
    for i in 0..13 {
        let mut c = b.clone(); c[8+i*8..16+i*8].fill(0);
        assert_eq!(decode(&c),Err(Error::Identity)); negative+=1;
        let mut ids = ids; ids[i]=0;
        assert_eq!(encode(&Envelope{ids,..fixture}),Err(Error::Identity)); negative+=1;
    }
    for i in [0,4,5,6,7,148,149,150,151] {
        let mut c=b.clone(); c[i]^=1;
        assert!(decode(&c).is_err()); negative+=1;
    }
    for n in [0u32,2,4,65537,u32::MAX] {
        let mut c=b.clone(); c[144..148].copy_from_slice(&n.to_be_bytes());
        assert!(decode(&c).is_err()); negative+=1;
    }
    let mut c=b.clone(); c.push(0); assert!(decode(&c).is_err()); negative+=1;
    let over=vec![0;MAX_PAYLOAD+1];
    assert_eq!(encode(&Envelope{payload:&over,..fixture}),Err(Error::Limit)); negative+=1;
    assert_eq!((positive,negative),(28,197));
    println!("GOLDEN_HEX={hex}");
    println!("RUST_CODEC_PASS positive={positive} negative={negative}");
}
