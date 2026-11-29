#!/bin/bash
# usage: opq.sh query_file out_file
q="$1"; o="$2"
for ep in https://overpass-api.de/api/interpreter https://overpass.private.coffee/api/interpreter https://maps.mail.ru/osm/tools/overpass/api/interpreter https://overpass-api.de/api/interpreter https://overpass.private.coffee/api/interpreter; do
  for w in 5 15; do
    curl -s -m 300 -A "research-script/0.1" --data-urlencode "data@$q" "$ep" -o "$o"
    if head -c 1 "$o" | grep -q '{'; then echo "OK $ep"; exit 0; fi
    echo "fail $ep: $(head -c 120 "$o" | tr '\n' ' ')"; sleep $w
  done
done
exit 1
