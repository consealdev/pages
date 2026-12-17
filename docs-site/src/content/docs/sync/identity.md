---
title: The identity
description: "sync.identity() returns the user's ECDH and ECDSA key pairs, the same on every device in their circle, for receiving sealed messages and signing."
sidebar:
    order: 6
---

`identity()` returns the user's identity: an ECDH key pair that messages to the user are sealed to, and an ECDSA key pair
that signs as the user, the same on every device in the circle. A message sealed to the user opens on any of their
devices, including one that joined after it was sent.

```ts
import { exportPublicKeyAsJwk, sign, unsealMessage } from '@consealdev/conseal';

const { ecdh, ecdsa, generation, past } = await sync.identity();
await publishPublicKey(await exportPublicKeyAsJwk(ecdh.publicKey));   // where others find it is the app's
const plaintext = await unsealMessage(ecdh.privateKey, ciphertext, iv, ephemeralPublicKey);
const signature = await sign(ecdsa.privateKey, data);
```

Each pair is a `CryptoKeyPair`. Others seal a message to `ecdh.publicKey` with the core's
[`sealMessage`](/docs/core/ecdh/), and check a signature with [`verify`](/docs/core/ecdsa/) and `ecdsa.publicKey`.

- **It travels in the keyring,** a record in the contract's reserved `_keyring` collection, sealed under the AEK like
  any other. Every sync pulls it, so a device that joins the circle, or recovers it from the mnemonic, has it after its
  first sync. On a device that doesn't hold it yet, `identity()` syncs first.
- **A rotation of the circle's key makes a new one.** The keyring has a record for each generation of the circle's key,
  and `identity()` gives the current one: new ECDH and ECDSA pairs, with `generation` the circle's. The earlier pairs
  stay in `past`, newest first, each with its `generation`, so a message sealed to an old public key still opens with
  `past[i].ecdh`, and a signature made with an old key still checks. `past` lists the pairs this device holds. The app
  publishes the new public keys again, and a revoked device holds only the pairs of the generations it knew.
- **Each generation's keyring opens under that generation's AEK only.** A revoked device holds the earlier AEKs and may
  write at the next generation's record id, so a record there that opens under an earlier AEK isn't the user's. It is
  treated as a keyring that doesn't open: `identity()` throws `KeyringError` and no identity is made over it, until the
  record is deleted from the storage.
- **It is made once.** The first sync that finds no keyring on the server creates one. When two devices create one at once,
  the one whose push conflicts takes the other's, and `identity()` hands out only key pairs the server has taken.
- **It is written back when lost.** Every sync pulls the keyring from the start, so when the server no longer has a record of it,
  as when its file was deleted from the user's Dropbox or OneDrive, a device that holds it sends it again in that same sync. When a
  device that didn't hold it made a new one first, as one that joins or recovers before any device that holds it syncs,
  this device takes that one instead.
- **It is never exported.** Exports and backups leave the keyring out, and the private keys `identity()` returns can't be
  exported. On the device the keyring sits in the `RecordStore` like every record: in plaintext, or sealed when the engine's
  [`sealAtRest`](/docs/sync/storage/#sealed-at-rest) is set.
- **It stays out of the app's view.** Sync events and the report's counts leave the keyring out. A keyring that didn't sync
  is listed in `failed` as `_keyring`.

`identity()` throws `KeyringError` when the keyring still isn't on the device after that sync: the sync didn't finish, or
the server's keyring doesn't open under this circle's AEK. Once that keyring is gone from the server, as when its file is
deleted, the next sync sends the device's own. It also throws whatever `sync` throws.
