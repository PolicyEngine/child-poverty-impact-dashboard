set -euo pipefail
D=.github/us-read-tanf; states=$(sed -n "${P}p" $D/parts.txt)
sudo fallocate -l 24G /mnt/swap-t && sudo chmod 600 /mnt/swap-t && sudo mkswap -q /mnt/swap-t && sudo swapon /mnt/swap-t
uv venv --quiet --python 3.11 "$RUNNER_TEMP/env"
VIRTUAL_ENV="$RUNNER_TEMP/env" uv pip install -q policyengine-us==2.147.3 policyengine-core==3.49.19 spm-calculator==1.1.0 numpy==2.4.6 pandas==3.1.2 tables==3.11.1 microdf-python==1.5.12 huggingface_hub==2.8.0
mkdir -p out sealed
[ "$FILE" = october ] && gh run download "$GITHUB_RUN_ID" --repo "$GITHUB_REPOSITORY" -n "oct-p$P" -D slices
for st in $states; do
  [ "$FILE" = december ] && { rm -rf slices; gh run download 51612895000 --repo "$GITHUB_REPOSITORY" -n "slice-$st" -D slices; }
  "$RUNNER_TEMP/env/bin/python" $D/tanf.py "$FILE" "$st" "slices/$st.h5" "$(awk -v s="$st" '$1==s{print $2}' $D/official.txt)" "out/${FILE}_$st.json" 2>&1 | grep -E "done|Error|line [0-9]" || true
done
tar -C out -cf - . | openssl cms -encrypt -binary -stream -aes-256-cbc -outform DER -out "sealed/$FILE-p$P.bin" .github/us-read-rent/public.pem
[ "$(ls out | wc -l)" = "$(echo $states | wc -w)" ]
