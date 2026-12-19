---
title: Transports and stores
description: "The SyncTransport, CircleTransport, RecordStore and CircleStore interfaces to implement for routes or local storage of your own, and what each method does."
sidebar:
    order: 7
---

The engine and the circle client hold every cryptographic step and all of the logic. What they leave to the app is two
kinds of thing: the HTTP, as a transport, and the local storage, as a store. The package has a ready-made one of each
that fits the common case: the [fetch transports](/docs/sync/backend/), `IndexedDbCircleStore`, and for tests and Node,
`MemoryCircleStore` and `MemoryRecordStore`. This page is for an app whose backend has routes of its own, or whose records
live somewhere other than memory.

## SyncTransport

A `SyncTransport` carries the sync contract's requests and answers, and a blob's bytes to and from the storage URLs the
server presigns. It throws `SyncTransportError` with the status and the body's `code` for every answer that isn't a
success, and lets network errors through.

| Method | Route |
|---|---|
| `getConfig()` | `GET /`: the collections the server accepts, each with its `maxRecordBytes` and `maxBlobBytes`, and the `maxBatchItems` and `maxPageItems` the client keeps to |
| `pull(collectionId, cursor, limit)` | `GET /{collectionId}`: one page of records, its `cursor` and `hasMore` |
| `push(collectionId, items)` | `POST /{collectionId}`: the result of each item: a version, or a conflict with the server's current record, or an error |
| `putBlob(collectionId, recordId, blobId, sealed)` | `POST /{collectionId}/{recordId}/blobs/{blobId}` with the size, then the upload to the storage URL that returns |
| `getBlob(collectionId, recordId, blobId)` | `GET` on the same route, then the download from the storage URL. `undefined` when storage holds no such blob |
| `deleteBlob(collectionId, recordId, blobId)` | `DELETE` on the same route. Deleting a blob that isn't there succeeds |

A server built to the contract needs this device's id in the
`Conseal-Device-Id` header on every one of these routes, and answers a
request without it with `400 invalid_request`. The interface passes no
id, so a transport gets it itself, as `FetchSyncTransport` reads it from
its `circle`.

## CircleTransport

A `CircleTransport` has one method for each circle route: create the circle,
read the commitment, store and read a device's wrapped AEK, post and poll a
join request, approve or deny it, list and revoke devices, rotate the key and
read its history. Every value it moves is already encoded for JSON. Every
method acts for the signed-in user, and throws for an answer that isn't a success, except
where it returns `undefined`.

The seven methods only a member calls take `callerId`, this device's id,
which `CircleClient` passes. A server checks that the device is in the
circle and not revoked. A transport with no server to check it, such as
the ones on the user's own storage, can leave the parameter out of the
other five. `rotateCircle` and `getHistory` need it there too: they read
the caller's own device file, and refuse a device that has none.

| Method | Route |
|---|---|
| `createCircle(circle)` | `POST /`: registers the founding device, the AEK commitment and the rotation verifier |
| `getCommitment()` | `GET /`: the commitment, or `undefined` when the account has no circle |
| `getWrappedAek(deviceId)` | `GET /devices/{deviceId}/wrapped-aek`: or `undefined` when the server doesn't know the device or it was revoked |
| `saveWrappedAek(deviceId, wrappedAek, sealedMeta, challengeId?)` | `PUT /devices/{deviceId}/wrapped-aek`. `sealedMeta` is the device's name and platform, sealed under the AEK; `undefined` keeps the one stored. `challengeId` is set when the device joined through the ceremony, and absent after a recovery |
| `createJoin(request)` | `POST /joins`: returns the challenge's id and the account's commitment |
| `getJoinStatus(challengeId)` | `GET /joins/{challengeId}`: `pending`, `authorized` with the sealed AEK and its passphrase check, `expired` or `denied` |
| `listPendingJoins(callerId)` | `GET /joins`: each request with its `receivedAt`, the server's time in Unix milliseconds, never the request's own |
| `authorizeJoin(challengeId, sealedAek, passphraseCheck, callerId)` | `POST /joins/{challengeId}/authorize` |
| `denyJoin(challengeId, callerId)` | `POST /joins/{challengeId}/deny` |
| `listDevices(callerId)` | `GET /devices`: each device with its `sealedMeta` as stored, which `CircleClient` opens |
| `revokeDevice(deviceId, callerId)` | `DELETE /devices/{deviceId}` |
| `rotateCircle(rotation, callerId)` | `POST /rotation`: the proof that this device holds the current AEK, the new commitment, generation and verifier, this device's new wrapped AEK and sealed name, and the history of earlier AEKs sealed under the new one. It revokes every other device. A server checks, in this order, that the caller is in the circle, `409 stale_rotation` when the generation isn't the circle's plus one, and `403 invalid_rotation_proof` when the proof isn't the one the circle's verifier is the hash of |
| `getHistory(callerId)` | `GET /history`: the circle's generation and the sealed history, which is `undefined` for a circle never rotated |

Each `callerId` goes in the request's `Conseal-Device-Id` header.

The commitment is the SHA-256 of the raw AEK, in base64. It changes only by a rotation: a server that lets it change in
any other way allows key substitution.

## RecordStore

A `RecordStore` keeps each record and its sync state, and the pull cursor of
each collection, on the device: IndexedDB, OPFS or memory. It holds the
values in plaintext, unless the engine [seals them](#sealed-at-rest). The
engine reads and writes only through these methods, and keeps nothing else.
It names a collection by the registry's name, which never leaves the device,
and by `_keyring`, the engine's own for the
[identity](/docs/sync/identity/): a store that sets up a place per
collection, such as an IndexedDB object store, sets up that one too.

| Method | |
|---|---|
| `get(collection, id)` | One record, or `undefined` |
| `put(collection, id, record, expectedRev)` | Writes the record, or deletes the stored one when `record` is `undefined`, only if the stored record's `rev` is still `expectedRev` (`undefined`: no stored record). Returns whether it wrote. The check and the write are one atomic step, such as one IndexedDB transaction |
| `pending(collection)` | The records with `pending` set |
| `list(collection, after, limit)` | Up to `limit` of the collection's records in id order, from the first id after `after`, or from the start when it is `undefined`. Export pages through a collection with it, so a page needn't be one consistent snapshot |
| `getCursor(collection)`, `setCursor(collection, cursor)` | Where the collection's next pull starts. `undefined` starts from the beginning |
| `getBlob`, `putBlob`, `removeBlob`, `pendingBlobs` | The collection's blob changes that wait for a sync: sealed blobs to upload, and blobs to delete. A blob attached offline stays on the device until it uploads |

A `LocalRecord` is `{ id, value, version, schemaVersion, pending, rejected, rev }`: the value, local-only fields
included, and `undefined` when the device deleted it and the delete isn't pushed; the server version the copy builds on;
whether the value has a change the server doesn't have; the code the engine stopped retrying with; and `rev`, which rises
on every write to the record, so no write overwrites one it didn't see.

### Sealed at rest

A store that holds plaintext lets the app index and query its records, and
lets anyone who can read the device's storage read them. An app whose
records shouldn't sit readable there sets `sealAtRest` on the engine, with a
circle client that holds the AEK [in memory
only](/docs/sync/circle/#holding-the-aek-in-memory-only):

```ts
const circle = new CircleClient({ transport: circleTransport, store: circleStore, aekInMemory: true });

const sync = new SyncEngine({
    collections,
    transport: syncTransport,
    store: myRecordStore,
    keyring: circle,
    sealAtRest: true,
});
```

The engine then seals each record's whole value, a collection's local-only
fields included, before it reaches the store, and opens it when it reads. It
seals under a key it derives from the AEK with `deriveKey`, bound to the
record's collection and id, so a value moved to another record doesn't open.
The server's copy is sealed under another key. The engine derives the key
for each call and never keeps it. While the circle is locked, `sync` throws
what the keyring throws, and so does each call that has a record to open or
write: `get`, `save`, `remove`, `list`, `identity`, `exportAll` and
`importAll`. The records open again once the device is unlocked. The keyring
is anything that has `aek()` and `deriveKey(purpose)`, and a read-only
`aekInMemory` that is `true`: a `CircleClient` made with `aekInMemory: true`
is one. Without that, `new SyncEngine` throws `SyncConfigError`, since a key
kept in storage would sit beside the records it seals.

A keyring with `pastAeks()` and `deriveKeys(purpose)`, as a `CircleClient` has,
lets the engine open what it sealed before a [rotation of the circle's
key](/docs/sync/circle/#rotating-the-key): it opens under each key in turn and
seals under the first. A keyring without them knows only its current AEK. The
[identity's](/docs/sync/identity/) keyring for a generation opens under that
generation's AEK alone.

| What the store holds | |
|---|---|
| Sealed | The value of every record, the [keyring](/docs/sync/identity/) and the keys of waiting blobs among them |
| As before | The record's id, the server version it builds on, its `schemaVersion`, whether it is pending or rejected (a delete waiting to be sent shows as a pending record with no value), and its `rev`. The collection names, the pull cursors and the sealed blobs waiting for a sync are as they were |

Whoever reads the storage therefore sees how many records each collection
holds, their ids and sizes, and which wait for a sync, but no value. A store
that reads inside a value, such as an IndexedDB index on one of its fields,
finds the sealed value there. Keep what the app sorts and searches by in
memory while it is unlocked, built from the engine's `list`:

| Engine method | |
|---|---|
| `sync.list(collection)` | Every record in the collection that isn't deleted, opened, in id order: `{ id, value, version, pending, rejected }`. It reads the whole collection, and throws `UnreadableRecordError` when a stored record doesn't open |

A record that doesn't open, because another AEK sealed it or it was altered,
makes the reads of its collection throw. So an app clears its store when the
AEK is replaced, as when the circle is set up again, and when it turns
`sealAtRest` on over a store that holds plaintext records.

## CircleStore

A `CircleStore` keeps what a device holds for the circle, in values that survive a structured clone:

| Key | Holds |
|---|---|
| `deviceId` | This device's id in the circle |
| `secretKey` | Its Secret Key, as raw bytes |
| `wrappedAek` | Its wrapped AEK, encoded |
| `aekCommitment` | The circle's AEK commitment, base64, as this device took it with the AEK. Its join codes cover it |
| `aek` | The unlocked AEK, a non-extractable `CryptoKey`, while the device is unlocked |
| `generation` | How many times the circle's AEK was replaced when this device took the one it holds; 0 for a circle never rotated |
| `sealedHistory` | The AEKs the circle held before this one, sealed under it, encoded; absent for generation 0 |
| `pastAeks` | Those AEKs as non-extractable `CryptoKey`s, newest first, while the device is unlocked |

It has `get(key)`, `put(key, value)` and `delete(key)`.
