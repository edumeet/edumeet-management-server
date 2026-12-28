# Attendance lists

A managed room can keep a list of who was in each of its meetings, and when. This is off until a
tenant allows it and a room turns it on.

## Turn it on

1. Tenant defaults, `attendanceDays`: allows the tenant's rooms to keep lists, and sets after how
   many days a list is deleted (1 to 365). Empty: no new lists. A super admin can lock the setting
   with `attendanceDaysLock`.
2. Room, `attendanceEnabled`: the room keeps lists, from its next meeting on.

Before lists are kept, describe them in the privacy notice of the service. The client's template
has a paragraph for it.

## What a list contains

One list covers one meeting, from the first person who joins to the last one who leaves. For each
person it has the display name and the times of joining and leaving; for someone who was signed in,
also the name and the email address of the account. An entry stays as it was when the account is
changed or deleted.

- Everyone is told when they enter the meeting, and an icon in the top bar shows it during the
  meeting. Someone who leaves at once is listed too.
- Bots, such as a recorder, are not told and not listed. Time in the lobby does not count.
- Someone who joins by phone or through a room system is listed as a guest, unless they sign in
  during the call.
- Unmanaged rooms keep no lists.

## Who can read it

The owners of the room, the admins of the tenant and super admins, in the settings of the room.
They can download a list as an Excel or CSV file, with one row for each time someone was there. Room
owners see the account names and email addresses in it also when the tenant hides user details from
users who are not admins (`hideUserDetails`).

Nobody can change or delete a list; it is deleted when its days are over, or together with its
room. A changed number of days applies to new lists.

## How it works

The room server sends its report at most once a minute, and once more when the meeting ends, to
`attendance-reports`. When the management server cannot be reached, the room server keeps the
report and tries again for an hour after the end of the meeting. A meeting that is running when the
room server restarts gets a second list. See `attendanceLists` and `attendance-reports` in the
[API reference](api/README.md).
