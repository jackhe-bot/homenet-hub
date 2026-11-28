#!/bin/sh
# Forced key only: never evaluate client input or accept arbitrary commands.
set -eu
set -f
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
unset ENV BASH_ENV CDPATH
[ "$#" -eq 0 ] || exit 126
[ "${SSH_CONNECTION%% *}" = '192.168.31.10' ] || exit 126
case "${SSH_ORIGINAL_COMMAND-}" in
  ''|'/usr/local/sbin/homenet-istore-filesystem-readonly.sh') ;;
  *) exit 126 ;;
esac
printf '%s\n' 'HOMENET_ISTORE_DF_V1'
LC_ALL=C /bin/df -Pk / /overlay
