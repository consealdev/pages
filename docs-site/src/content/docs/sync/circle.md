---
title: The circle client
description: "CircleClient sets up the circle, unlocks a device, joins and approves devices, recovers from the mnemonic, revokes devices and rotates the key, over the app's transport."
sidebar:
    order: 2
---

`CircleClient` is the [circle](/docs/concepts/circle/) ceremony without a screen. It holds the state machine and every
cryptographic step. The app gives it a [transport](/docs/sync/backend/) for the HTTP and a store for the device's keys,
and renders what it reports. The [UI components](/docs/ui/overview/) are screens over it.

```ts
import { CircleClient, IndexedDbCircleStore } from '@consealdev/conseal/sync';

const circle = new CircleClient({
    transport: circleTransport,                  // see Connecting to a backend
    store: new IndexedDbCircleStore('my-app'),   // the default in a browser; MemoryCircleStore in Node
});
```

`IndexedDbCircleStore` takes the name of its database, `conseal-circle` by default. It stores the AEK as a
non-extractable `CryptoKey`, so a script on the page can use it but can't read its bytes. It closes its connection when
another page of the app deletes or upgrades the database, so that page isn't left waiting, and opens it again on its next
call. `MemoryCircleStore` keeps everything in memory, for tests and for processes that join, act and leave.

An app that locks itself after a while without use passes
`aekInMemory: true`, so the unlocked AEK never goes into the store,
[below](#holding-the-aek-in-memory-only).

## The first device, and every visit after

```ts
// First device
const { mnemonic } = await circle.setup(passphrase, { name: 'Phone' });   // show the mnemonic once

// Every later visit
switch (await circle.status())
{
    case 'unlocked': break;
    case 'locked': await circle.unlock(passphrase); break;
    case 'unregistered': /* join or recover */ break;
}

// Sealing data
const aek = await circle.aek();
```

`setup` returns the 24-word mnemonic, the circle's root of trust. Show it to the user once and never store it.

## Methods

| Method | What it does |
|---|---|
| `setup(passphrase, deviceMeta?)` | Creates the circle with this as its first device, and unlocks it. Returns `{ mnemonic, deviceId, aekCommitment }` |
| `status()` | Where this device stands, from what it holds locally: `'unlocked'` (it holds the AEK), `'locked'` (it holds its keys and needs the passphrase) or `'unregistered'` (it holds no keys, so it has to join or recover) |
| `isRegistered()` | Asks the server whether it still knows this device: false when the device never registered or was revoked |
| `deviceId()` | This device's id, once it has created, joined or recovered the circle |
| `aekInMemory` | A read-only property: whether this client holds the unlocked AEK in memory only, as the [option below](#holding-the-aek-in-memory-only) makes it. The engine's `sealAtRest` reads it |
| `unlock(passphrase)` | Unlocks the device with its passphrase |
| `unlockWithAek(aek)` | Unlocks the device with an AEK the app held, such as one a passkey opened, [below](#unlocking-with-a-passkey) |
| `extractableAek(passphrase)` | The AEK as a key whose bytes can be read, to seal under another key. Keeps nothing |
| `lock()` | Forgets the unlocked AEK. The device keeps its keys and unlocks again with its passphrase |
| `aek()` | The AEK, for sealing the user's data. Throws `LockedError` until the device is unlocked |
| `deriveKey(purpose, options?)` | A key of the app's own, derived from the AEK, [below](#keys-of-the-apps-own) |
| `deriveKeys(purpose, options?)` | The keys `deriveKey` gives for each AEK the circle has held, the current one's first, [below](#keys-of-the-apps-own) |
| `generation()` | How many times the circle's AEK was replaced: 0 for a circle never rotated |
| `pastAeks()` | The AEKs the circle held before its current one, newest first, as non-extractable keys. Throws `LockedError` until the device is unlocked |
| `startRotation(passphrase)` | Starts replacing the circle's AEK. Returns a [`PendingRotation`](#rotating-the-key) with the 24 new words |
| `recover(mnemonic, newPassphrase, options?)` | Recovers the circle on this device from the mnemonic, [below](#recovering) |
| `startJoin(deviceMeta?)` | Starts joining an existing circle from this device. Returns a [`JoinSession`](#joining-a-device) |
| `pendingJoins()` | The join requests waiting for this device, each with its `verificationCode` |
| `approveJoin(join, passphrase, true)` | Approves a request, once the user has confirmed that the codes match |
| `denyJoin(challengeId)` | Denies a request |
| `devices()` | The circle's devices, each with `deviceId`, `name`, `platform` and `registeredAt` when they are known, and `current` on this one. Throws `LockedError` until the device is unlocked |
| `revokeDevice(deviceId)` | Revokes a device: the server refuses it from then on, so a device that follows the contract stops syncing. It keeps the AEK it already holds, so revoking isn't taking the key back: [rotating the key](#rotating-the-key) is. Someone holding the device can edit its requests to name another device, and go on until its sign-in ends ([security](/docs/security/circle/#44-what-the-server-holds-and-refuses)). On the user's own Dropbox or OneDrive a revoked device goes on syncing until every sign-in it has there is cut ([Dropbox](/docs/cloud/dropbox/#security), [OneDrive](/docs/cloud/onedrive/#security)) |

`deviceMeta` is what a device calls itself in the device list:
`{ name?, platform? }`, a name of at most 256 characters and a platform of
at most 64. `setup`, `recover` and `startJoin` throw `TypeError` past those
limits, before anything is sent. The client seals it under the AEK, padded
to one size so its size doesn't give the name away, before it is sent, so
neither a server nor a folder on the user's own storage holds it in plain
text, and opens it in `devices()`. A device whose sealed value doesn't
open, such as one added without the AEK, lists with no name. `unlock`
throws `WrongPassphraseError` when the passphrase doesn't open the key,
and `DeviceNotRegisteredError` when the device has to join or recover
instead.

## Holding the AEK in memory only

By default the unlocked AEK sits in the store, so every visit finds the
device unlocked until `lock()`. With `aekInMemory`, the client holds it in
memory only. The store keeps the Secret Key and the wrapped AEK as always,
and each new client starts locked, as after a reload or a closed app:

```ts
const circle = new CircleClient({
    transport: circleTransport,
    store: new IndexedDbCircleStore('my-app'),
    aekInMemory: true,
});

if (await circle.status() === 'locked') await circle.unlock(passphrase);
// ... later, after a while without use:
await circle.lock();
```

`status()`, `aek()` and `lock()` work from memory. The app decides how long
an unlock lasts and calls `lock()` when it ends. Setting up, joining and
recovering unlock the device in memory too.

The engine's [`sealAtRest`](/docs/sync/storage/#sealed-at-rest) needs a client
like this: it seals the records on the device under a key that it derives
from the AEK for each call and never keeps, and the client lets go of the
AEK when it locks.

## Keys of the app's own

`deriveKey` derives an AES-GCM key from the AEK with HKDF-SHA-256 under the
`purpose` label, for data the app seals apart from what it syncs. Every
device of the circle derives the same key, and a different `purpose` gives
an unrelated key. An empty `purpose` throws a `TypeError`.

```ts
const key = await circle.deriveKey('secrets');                   // a client with aekInMemory, while unlocked
const same = await circle.deriveKey('secrets', { passphrase });  // any client, locked or not
```

| Option | What it does |
|---|---|
| `passphrase` | Opens the AEK with it for this key, and keeps nothing. A client that keeps the AEK in the store needs it: the AEK there can be used but its bytes can't be read, so it can't make the key |
| `extractable` | Lets the key's bytes be read, to seal them under another key. Needs `passphrase`. Off by default |

Without `passphrase`, the key comes from the AEK the client holds unlocked,
which only a client with `aekInMemory` can derive from: it keeps the HKDF
material beside the AEK, non-extractable, and lets go of both on `lock()`.
Both ways give the same key, and only the passphrase gives one whose bytes
can be read: without it, a script running in the page could take a key that
still works after `lock()`. Without `passphrase`, a locked client throws
`LockedError`, and `extractable`, or a client that keeps the AEK in the
store, throws `TypeError`.

After a [rotation](#rotating-the-key), what the app sealed under a derived key opens only with the key of the AEK that
was current then. `deriveKeys(purpose)` gives one key for each AEK the circle has held, the current one's first: seal
with the first, and open with each in turn. A client with `aekInMemory` keeps the material for all of them beside the
AEK, and `passphrase` opens them from the AEK. The keys are non-extractable.

## Unlocking with a passkey

A passkey can unlock the device as the passphrase does. Where the browser
has WebAuthn's PRF extension, seal the AEK's bytes under a key from the
passkey's PRF output, keep the sealed copy on this device only, and unlock
with the AEK it opens:

```ts
import { importAesKey } from '@consealdev/conseal';

// Turning the passkey on: the user types the passphrase once.
const aek = await circle.extractableAek(passphrase);
const raw = await crypto.subtle.exportKey('raw', aek);
// ... seal raw under the passkey's key, and keep the sealed copy on this device

// Each unlock after that: the passkey's key opens the sealed copy, here `opened`.
await circle.unlockWithAek(await importAesKey(opened, true));
```

After a [rotation](#rotating-the-key) the sealed copy still holds the earlier
AEK, so `unlockWithAek` throws `CommitmentMismatchError` on the rotating device.
Seal the new AEK from `extractableAek(passphrase)` again once `confirm()` has
returned.

`extractableAek` opens the AEK with the passphrase, keeps nothing and leaves
the device locked or unlocked as it was. `unlockWithAek` takes the AEK as an
extractable key, checks it against the commitment the device took with the
circle's AEK, and keeps a non-extractable copy. A key that isn't extractable
throws `TypeError`, another key throws `CommitmentMismatchError` and leaves
the device as it was, and a device with no keys throws
`DeviceNotRegisteredError`. Let go of the extractable keys once
they are used: a script that can use a non-extractable key still can't read
its bytes.

## Joining a device

On the new device:

```ts
const session = await circle.startJoin({ name: 'Laptop' });
session.subscribe(state => render(state));   // show state.verificationCode while it's 'waiting'
await session.check();                       // poll until 'authorized'
await session.finish(passphrase);            // 'done': the device is in the circle and unlocked
```

On a trusted device:

```ts
const [join] = await circle.pendingJoins();
// Show join.verificationCode. Only once the user confirms it matches the new device's code:
await circle.approveJoin(join, passphrase, true);
```

Both codes cover the account's commitment and the new device's key. The new device reads the commitment before it makes
its key pair, and the trusted device uses the one it keeps, so a key or a commitment the server swaps changes one of the
codes. `approveJoin` takes `true` as its third argument to say the user has confirmed the match: approving without the
comparison hands the AEK to whoever posted the request. A request waits five minutes by the server's clock, and
`approveJoin` throws `JoinExpiredError` for an older one.

### The join session

`startJoin` returns a `JoinSession`. It has `challengeId`, `deviceId` and `verificationCode`, a `state` to render,
`subscribe(listener)`, which calls the listener with the current state now and on every change and returns a function that
stops it, `check()`, which asks the server once whether the request was approved, and `finish(passphrase)`.

| `state.scene` | Meaning |
|---|---|
| `waiting` | The request is posted. Show `verificationCode`, and ask the user to approve on a trusted device |
| `authorized` | Approved. Ask for the passphrase and call `finish` |
| `finalizing` | The device is taking the key and registering |
| `done` | The device is in the circle and unlocked, with `deviceId` |
| `expired`, `denied` | The join is over. Start a new one to try again |
| `failed` | The join is over, with the `error`. Start a new one to try again |

`finish` takes the passphrase this device will unlock with, which must be the approving device's. A mismatch throws
`WrongPassphraseError` and the session stays `authorized`, so the user can try again. The key is taken only with the
approving device's passphrase check, which vouches for it: an approval without one, or whose check vouches for another
key, ends the session as `failed` with `UnverifiedKeyError`, and a key that doesn't match the account's commitment ends
it with `CommitmentMismatchError`.

After a [rotation](#rotating-the-key), `finish` also reads the circle's key history once the device is registered. A
failure there, such as a lost connection, leaves the session `authorized` with the device registered and no keys kept:
call `finish` again, which goes on from there, and a history that doesn't open throws `KeyHistoryError`.

## Recovering

```ts
const { deviceId } = await circle.recover(mnemonic, newPassphrase, { revokeOtherDevices: true });
```

`recover` derives the AEK from the mnemonic and checks it against the
account's commitment before anything is registered, so a mistyped phrase
that still passes the BIP-39 checksum throws `CommitmentMismatchError`
and replaces nothing. The device keeps its id when the server still
knows it, and wraps the AEK under the new passphrase.
`revokeOtherDevices` revokes every other device once this one is
recovered, for when the others may be lost or compromised. On the user's
own Dropbox or OneDrive that takes them off the list only: cut every
sign-in they have there as well ([Dropbox](/docs/cloud/dropbox/#security),
[OneDrive](/docs/cloud/onedrive/#security)). It
returns `{ deviceId, aekCommitment }`.

After a [rotation](#rotating-the-key), recover with the newest words: the earlier words are refused with
`CommitmentMismatchError`, since the commitment is now the new AEK's. `recover` also reads the circle's key history and
opens it with the recovered AEK, so the device opens every record the circle holds. A history that doesn't open, or
doesn't match the circle's generation, throws `KeyHistoryError`. The circle
already lists the device by then, since the history is read by a member, and
the device keeps no keys: call `recover` again on the same `CircleClient`, which registers under the same
id (a new instance makes a new id), or revoke the entry from another device.

## Rotating the key

Revoking a device doesn't take back the AEK it holds. To take it back, replace the circle's AEK. A device that is lost
or stolen then reads nothing that is written after. Rotating is very disruptive: every other device is revoked and has
to join again, so offer it for a device the user has lost, and for one they still have only after they have wiped the app
out on it.

```ts
const rotation = await circle.startRotation(passphrase);   // nothing is sent yet
showOnce(rotation.mnemonic);                                // 24 new words, for the user to write down
// Once the user confirms the words are written down:
const { generation, aekCommitment } = await rotation.confirm();
```

`startRotation` takes this device's passphrase, and throws `WrongPassphraseError` when it is wrong and
`DeviceNotRegisteredError` on a device that isn't in the circle. It makes a new AEK from the new words and sends
nothing. `confirm()` is what changes the circle, so call it only once the user says the words are written down, and
never store or send the words. `cancel()` drops a rotation that wasn't confirmed, and the words it showed open nothing.

`confirm()` replaces the circle's commitment with the new AEK's, keeps the AEKs the circle held before, sealed under the
new one, and revokes every other device. Against a server that is one step; on the user's own Dropbox or OneDrive it is
several files, written in a fixed order. When it returns, this device holds the new AEK, unlocked.

A rotation shows the circle a proof that only a device holding the current AEK makes, so a device that registered with
the user's sign-in alone, or one that holds an earlier AEK, can't rotate the key: the server answers `403
invalid_rotation_proof`. On Dropbox and OneDrive there is no server to check it.

- **The other devices join again.** A device finds out the key was replaced by reading the circle's commitment
  (`getCommitment()` on the [transport](/docs/sync/storage/)) and comparing it with the `aekCommitment` it kept in its
  [`CircleStore`](/docs/sync/storage/#circlestore): only a rotation changes it. A server also refuses its calls with
  `403 device_revoked`. On Dropbox and OneDrive nothing refuses its sync, its listing or its join, but its device file is
  gone: `isRegistered()` returns false, and `startRotation` still shows 24 words, but `confirm()` throws
  `403 unknown_device`. It joins
  as a new device, through the ceremony of [joining a device](#joining-a-device), and the user compares the codes on it
  and on a device that holds the new AEK as for any join. The codes cover the new commitment. No device takes the new
  AEK any other way.
- **The earlier keys stay.** A joining or recovering device reads the history with the new AEK, and `pastAeks()` gives the
  earlier ones. The engine opens a record, a device's name and a value kept by `sealAtRest` with the current AEK and then
  the earlier ones, and seals only with the current one. A record moves to the new key when it is next written, and
  nothing is sent again.
- **The words are new.** The newest words recover the circle and open every record. The earlier words are refused.
- **A device that is revoked keeps what it holds.** It opens every record it pulled, and every record written before the
  rotation, with the AEK it holds. It opens none written after. A revoked device with a sign-in on the user's own Dropbox
  or OneDrive can still write records sealed under the old AEK, which the devices open as any old record.
- **The identity changes with the key.** `identity()` gives new key pairs, and the earlier pairs in `past`, [see the
  identity](/docs/sync/identity/). The app publishes the new public keys again.
- **Channel keys are not rotated.** A channel with a fresh key is a new channel.

A `confirm()` that fails on the network can be called again with the same words, and one called while another is going
waits for it. When the circle took the rotation and only the answer was lost, the second call finds the commitment is
this rotation's and returns its result. A `SyncTransportError` with `409` and `stale_rotation` means another device rotated first: this rotation
can't land, so start another. `confirm()` throws `RotationStateError` once the rotation is confirmed or cancelled.

## What the app has to do

The library can't enforce these, so the app must:

- **Show the code on both devices, and require the user to confirm that they match** before `approveJoin`. The
  comparison is the ceremony's defence against a substituted key.
- **Show the errors in the app's own words.** They are listed under [Errors](/docs/sync/errors/).
- **Show the mnemonic once**, and never store it or send it. A rotation's new words too.
- **Warn before a rotation, and have the user confirm the new words.** A rotation revokes every other device. Call
  `confirm()` only after the user says the words are written down.
- **Show the code on each device that joins again** after a rotation, and require the user to confirm that they match.
