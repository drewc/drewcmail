#!/bin/sh
# drewcmail on ekube → gimmy (for now): every tag as a `notmuch dump`, then the mail and config
# mirrored. The Xapian database is copied as it is (it may be mid-write): restore = `notmuch new`
# + `notmuch restore` from the dump, which is taken first. Run by drewcmail-backup.timer.
set -eu
DEST=${DREWCMAIL_BACKUP_HOST:-gimmy.lan}
SRC=$HOME/drewcmail
podman exec drewcmail notmuch dump --gzip --output=/config/notmuch-tags.dump.gz
ssh -o BatchMode=yes "$DEST" 'mkdir -p .local/share/drewcmail/mail .config/drewcmail && cat > .local/share/drewcmail/BACKUP-OF-EKUBE' <<NOTE
This is a backup of drewcmail's data on ekube (~/drewcmail), copied by its drewcmail-backup.timer.
The live mail runs on ekube. Do not run a drewcmail with this data: it would sync the same Gmail
and Proton accounts a second time. bin/drewcmail-dev refuses while this file exists.
Last copy started: $(date -Is)
NOTE
# --max-delete: if ekube's copy were ever wiped, don't wipe the backup with it
rsync -aHAX --numeric-ids --delete --max-delete=20000 "$SRC/mail/" "$DEST:.local/share/drewcmail/mail/"
rsync -aHAX --numeric-ids --delete --max-delete=2000 "$SRC/config/" "$DEST:.config/drewcmail/"
echo "drewcmail backup to $DEST done"
