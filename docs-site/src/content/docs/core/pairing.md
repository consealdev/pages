---
title: "Pairing: a device outside the circle"
description: "Give a device outside the circle one sealed session with the user's device: a QR code, a proof, a six-digit code, and items under a key for each direction."
sidebar:
    label: Pairing
    order: 13
---

One sealed session between a device outside the user's circle, such as a
library computer, and one device of the circle. The outside device never
gets the circle AEK: it sees only what is sent to it during the session.
The two pass items through a relay your app runs, and the relay stores
only ciphertext.

```
Outside device                      Relay                    User's device
--------------                      -----                    -------------
createPairingOffer → QR code   ─────── camera ──────────→    decodePairingOffer
                                                             acceptPairingOffer
                                ←── its public key ────────
completePairing
  shows its code
  sends the proof              ────── proof ─────────────→   confirmPairing
                                                               shows its code
the user confirms the codes match, on the outside device
sealPairingItem / openPairingItem  ←───── items ─────→       sealPairingItem / openPairingItem
```

Nothing reaches the relay before the user's device answers, so the
outside device needs no account: the user's device, signed in, creates
the session there.

## Signatures

```ts
createPairingOffer(): Promise<{ offer: PairingOffer; token: string; pending: PendingPairing }>
encodePairingOffer(offer: PairingOffer): Promise<string>
decodePairingOffer(text: string): Promise<PairingOffer>

acceptPairingOffer(offer: PairingOffer, circleAEK: CryptoKey): Promise<{
  publicKey: JsonWebKey
  acceptance: PairingAcceptance
  sealedAcceptance: ArrayBuffer
}>
completePairing(pending: PendingPairing, accepterPublicKey: JsonWebKey): Promise<{
  session: PairingSession
  proof: ArrayBuffer
}>
confirmPairing(acceptance: PairingAcceptance, proof: ArrayBuffer | Uint8Array): Promise<PairingSession>
openPairingAcceptance(requestId: string, sealedAcceptance: ArrayBuffer | Uint8Array, circleAEK: CryptoKey): Promise<PairingAcceptance>

sealPairingItem(session: PairingSession, itemId: string, plaintext: ArrayBuffer | Uint8Array): Promise<ArrayBuffer>
openPairingItem(session: PairingSession, itemId: string, sealed: ArrayBuffer | Uint8Array): Promise<ArrayBuffer>
hashPairingToken(token: string): Promise<string>

interface PairingOffer {
  requestId: string      // 16 random bytes, base64url
  publicKey: JsonWebKey  // the outside device's ECDH P-256 public key
  secret: string         // 32 random bytes, base64url: in the QR code only
  tokenHash: string      // SHA-256 of the outside device's token, base64url
}
interface PendingPairing {
  offer: PairingOffer
  privateKey: CryptoKey  // non-extractable
}
interface PairingAcceptance {
  readonly requestId: string
}
interface PairingSession {
  requestId: string
  role: 'offerer' | 'accepter'
  code: string           // six digits
  sendKey: CryptoKey     // non-extractable
  receiveKey: CryptoKey  // non-extractable
}
```

`circleAEK` is the user's circle AEK as their device holds it, unwrapped:
non-extractable is fine.

## Example

```ts
import {
  createPairingOffer, encodePairingOffer, decodePairingOffer, acceptPairingOffer,
  completePairing, confirmPairing, openPairingAcceptance, sealPairingItem, openPairingItem,
} from '@consealdev/conseal'

// The outside device: no sign-in, everything in memory only
const { offer, token, pending } = await createPairingOffer()
showQrCode(await encodePairingOffer(offer))

// The user's device, signed in and unlocked, after the scan
const scanned = await decodePairingOffer(scannedText)
const { publicKey, acceptance, sealedAcceptance } = await acceptPairingOffer(scanned, circleAEK)
// POST /pairings { requestId, offererPublicKey: scanned.publicKey, accepterPublicKey: publicKey, tokenHash: scanned.tokenHash }
// Keep sealedAcceptance. Show no code yet: say to go on at the outside device

// The outside device, once the user says they scanned
// GET /pairings/:requestId with the token → the accepting device's public key
const { session, proof } = await completePairing(pending, accepterPublicKey)
// POST /pairings/:requestId/items, the proof first. Show session.code, and nothing else yet

// The user's device, checking the items
const mine = await confirmPairing(acceptance, proofFromRelay)  // throws unless the outside device took its key
// Show mine.code. The user compares the codes and confirms on the outside device

// Either side, once the user has confirmed
const sealed = await sealPairingItem(session, itemId, bytes)
const opened = await openPairingItem(mine, itemId, sealed)

// The user's device after a reload or a lock
const again = await openPairingAcceptance(requestId, sealedAcceptance, circleAEK)
const resumed = await confirmPairing(again, proofFromRelay)
```

## The proof and the code

The offer reaches the user's device through the camera, so that device
holds the outside device's real public key. Its answer reaches the
outside device through the relay, which could hand over a key of its
own. Without the offer's secret, a relay derives keys that open nothing.
Someone who saw the QR code has the secret, though, and can pair with the
outside device: by answering first, or with a relay that puts their key
in place of the user's.

The proof is what catches it. `completePairing` seals an empty item under
the session the outside device derived, and `confirmPairing` opens it on
the user's device only when the outside device took that device's key.
The user's device gets its code only from `confirmPairing`, so it shows a
code only after the outside device has taken its one key: no one can read
that code and then search for a key that matches it. If the outside
device paired with someone else, the user's device shows no code at all.

`completePairing` takes one public key for a pending pairing. A second
call throws a `TypeError`, with the same key too, and so does a call after
one that threw, so a relay can't hand the outside device a second key
chosen to match the code the user's device shows. Keep the session and
proof the first call gave; a new try starts with a new offer.

Rules the library can't enforce, so the app must:

- **Pass the offer only in the QR code**, never through the relay. A
  relay that carries the offer can sit between the two devices.
- **Send the proof first.** Pass `completePairing` the first public key
  the relay gives, and send the proof as the session's first item.
- **Show or send nothing else on the outside device until the user
  confirms there that the codes match.** When the user's device shows no
  code, or another one, the outside device paired with someone else: drop
  the session.
- **On the user's device, show a code only from `confirmPairing`.** When
  the proof doesn't open, show none, and tell the user not to confirm on
  the outside device.

## The relay

The relay is your app's. It stores, per session, the request id, the two
public keys, the token's hash and the sealed items, the proof first. An
app's routes look like these:

| Route | For |
|---|---|
| `POST /pairings` | The user's device, signed in: the request id, both public keys and the token's hash |
| `GET /pairings/:requestId` | The outside device, with its token: the accepting device's public key, once there is one |
| `POST /pairings/:requestId/items` | Either side: a sealed item and its id |
| `GET /pairings/:requestId/items` | Either side: the items the other side sent |
| `DELETE /pairings/:requestId` | Ending the session: the relay deletes its items |

- The relay accepts only the first `POST /pairings` for a request id. The
  user's device it refuses tells the user that the outside device may
  have paired with someone else.
- It checks the outside device's token against the hash with
  `hashPairingToken`, so someone who saw the QR code can't act as the
  outside device.
- It ends the session when its time is up. The module has no clock.
- The app keeps what it saves keyed by the item id, so an item the relay
  sends twice changes nothing.

## Notes

- An item is IV (12) ‖ AES-GCM(the sending side's key, plaintext), with
  AAD = UTF-8(`"conseal-pairing-item:v1:" + requestId + ":" + itemId`).
  It doesn't open on the side that sealed it, in another session, or
  under another id.
- The proof is 28 bytes: an empty item, with AAD =
  UTF-8(`"conseal-pairing-proof:v1:" + requestId`).
- The sealed acceptance is 100 bytes, under the circle AEK, with AAD =
  UTF-8(`"conseal-pairing-acceptance:v1:" + requestId`). It opens only
  as its session, and gives the code again only with the proof.
- The QR code's text is `conseal-pairing:v1:` and 145 bytes as base64url.
  Chromium, Firefox, Safari and Node check the public key's point when
  they read it.
- Keep the outside device's token and pending pairing in memory only, and
  send the token only to the relay.
- Base64-encode the binary fields on the wire: the sealed items, the
  proof and the sealed acceptance.
- What pairing protects and relies on is in the
  [threat model](/docs/security/pairing/).
