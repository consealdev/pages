---
title: Keeping data in a folder
description: "@consealdev/conseal/cloud/folder syncs records and runs the circle in a folder on the user's computer, in Chrome and Edge on desktop, with no server."
sidebar:
    label: Folder
    order: 2
---

`@consealdev/conseal/cloud/folder` puts the user's records and their
circle in a folder on their computer, with no server and no account at a
provider. The browser reads and writes the sealed files there through the
File System Access API, in Chrome and Edge on a desktop computer.
`SyncEngine` and `CircleClient` take the two transports in place of the
[fetch transports](/docs/sync/backend/), and everything else about
[sync](/docs/sync/overview/) stays as it is.

An app that doesn't import this entry point loads none of its code.

## Picking the folder

The user picks a folder, on a click, and the app gives both transports
its handle:

```ts
import { CircleClient, SyncEngine } from '@consealdev/conseal/sync';
import { FolderCircleTransport, FolderSyncTransport } from '@consealdev/conseal/cloud/folder';

const directory = await showDirectoryPicker({ mode: 'readwrite' });
await saveDirectory(directory);   // the handle, kept in IndexedDB

const circle = new CircleClient({ transport: new FolderCircleTransport({ directory }) });
const syncTransport = new FolderSyncTransport({ directory, collections });
const sync = new SyncEngine<Notes>({ collections, transport: syncTransport, store, keyring: circle });
```

| Option | |
|---|---|
| `directory` | The directory that holds the app's data, with `readwrite` access: a `FileSystemDirectoryHandle`, or a function that returns a promise of one, which the transports call for each of their calls. It can be what the user picked, or a directory the app makes in it. Give both transports the same one |
| `collections` | `FolderSyncTransport` only. The registry the app gives `SyncEngine` |

`FolderSyncTransport` throws `SyncConfigError` for a collection id that
isn't 1 to 64 of letters, digits, `_` and `-`, for one that starts with
`_`, which marks the engine's own, and for two that differ only in case,
since a folder's paths may not tell them apart.

TypeScript's DOM library doesn't declare `showDirectoryPicker`,
`queryPermission` or `requestPermission`. The
`@types/wicg-file-system-access` package does.

## Using the folder again

The app keeps the handle in IndexedDB. When the page opens later, the
browser may ask the user for access again:

```ts
const directory = await loadDirectory();
if (await directory.queryPermission({ mode: 'readwrite' }) !== 'granted') {
    // on a click
    await directory.requestPermission({ mode: 'readwrite' });
}
```

## One browser, one computer

A folder is for one browser on one computer. Its tabs take turns through
Web Locks. Nothing else is supported: not another browser or browser
profile, and not a folder that a service copies, such as one inside the
folder a Dropbox or OneDrive app syncs on the computer. Neither takes part
in the locks, and writes made at once may be lost.

There is no join: no other device reaches the folder to approve one.
`createJoin` is refused with `403 join_unsupported` and no join is ever
pending. A browser that didn't set the folder up, such as one on a new
computer with a copy of it, recovers with the recovery phrase:
[`<conseal-unlock no-join>`](/docs/ui/elements/#conseal-unlock) opens on
it.

## In the folder

```
sync/<collectionId>/<recordId>/<recordId>.<n>.json   version n of a record, or a tombstone
sync/<collectionId>/<recordId>/<blobId>              a sealed blob
circle/commitment.json                               the AEK commitment, written once
circle/commitment.<generation>.json                  the commitment of a later generation, written once
circle/history/<commitment>.json                     the earlier AEKs, sealed under the AEK with that commitment (lowercase hex)
circle/devices/<deviceId>.json                       a device's wrapped AEK, and its name and platform sealed
```

The [Dropbox](/docs/cloud/dropbox/) and
[OneDrive](/docs/cloud/onedrive/) transports keep the same files in the
same folders. So data copied from either into the folder opens as it is,
with the same recovery phrase.

A record's version is the `n` in its file's name. A save creates version
`n + 1` and deletes the older ones, and a file is never written over. A
record file deleted outside the app is passed over. A file edited by hand
doesn't open: a device that reads it reports it and passes over it, and a
device that already holds that version doesn't read it again, so its next
save replaces it.

The keyring, which carries the user's [identity](/docs/sync/identity/),
is a record like the others, in `sync/_keyring/`. When its file is
deleted, the next sync of a device that holds it writes it back.

The transport sizes a sync to the folder: a record's ciphertext up to
about 112 MB and a blob up to 150 MB, 100 records to a push and 500 to a
pull. A pull looks at all the collection's records and returns those whose
versions changed since its cursor. `recordIds(collectionId)` gives the ids
of the records the collection has a file for, deleted records' tombstones
too, so an app can find the files deleted outside it.

There is no `waitForChange`: only the app's own tabs write in the folder.

## What a call throws

A call that can't reach the files throws what the browser threw:

| Case | Throws |
|---|---|
| The user has to give the page access again | `DOMException` named `NotAllowedError` |
| The directory is gone | `DOMException` named `NotFoundError` |
| The disk is full | `DOMException` named `QuotaExceededError` |

The circle transport refuses what the circle's rules refuse with the
contract's codes, such as `circle_exists` and `last_device`, as a backend
would.

## Security

There is no server to keep the circle's rules, and anyone who can read and
write the folder can break them, though not open anything: another user of
the computer with access, a program on it, or whatever backs the folder up
or syncs it elsewhere. The browser's permission on the folder is what the
app has there, and it guards nothing against other programs. A script on
the app's origin reaches everything in the folder the user picked, so ask
the user for a folder of the app's own.

The [threat model's page on the user's own storage](/docs/security/own-storage/)
says what that access allows and what it doesn't.
