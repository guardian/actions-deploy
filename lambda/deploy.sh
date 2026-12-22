#!/usr/bin/env bash
# Deploys a Lambda zip in two phases, run either side of the CloudFormation deployment:
#   --upload  uploads ZIP_FILE to s3://BUCKET/<Stack>/<Stage>/<App>/FILE_NAME
#   --update  points the single function matching TAGS at that S3 object
# Usage: deploy.sh [--upload] [--update]
set -euo pipefail

# Inputs, passed in by action.yaml as environment variables.
TAGS="${TAGS:-}"
BUCKET="${BUCKET:-}"
FILE_NAME="${FILE_NAME:-}"
ZIP_FILE="${ZIP_FILE:-}" # Only required for --upload.

# Parsed from TAGS by parse_tags. Parallel arrays because macOS bash 3.2 has no associative arrays.
tag_keys=()
tag_values=()

# Prints a GitHub Actions error annotation and exits.
fail() {
  echo "::error::$1" >&2
  exit 1
}

# Prints $1 without leading or trailing whitespace.
trim() {
  local s="$1"
  s="${s#"${s%%[![:space:]]*}"}"
  s="${s%"${s##*[![:space:]]}"}"
  printf '%s' "$s"
}

# Fails if the input named $1 has an empty value $2.
require_input() {
  [[ -n "$2" ]] || fail "$1 is required and must not be empty."
}

# Fills tag_keys and tag_values from TAGS, one key:value pair per line, ignoring blank lines.
parse_tags() {
  local line key value
  while IFS= read -r line; do
    [[ "$line" =~ [^[:space:]] ]] || continue

    key="$(trim "${line%%:*}")"
    value="$(trim "${line#*:}")"

    if [[ "$line" != *:* || -z "$key" || -z "$value" ]]; then
      fail "Invalid tag \"$line\". Each tag must be a non-empty key:value pair on its own line."
    fi

    tag_keys+=("$key")
    tag_values+=("$value")
  done <<< "$TAGS"
}

# Prints the value of the tag named $1, failing if it wasn't supplied.
tag_value() {
  local i
  for i in "${!tag_keys[@]}"; do
    if [[ "${tag_keys[$i]}" == "$1" ]]; then
      printf '%s' "${tag_values[$i]}"
      return
    fi
  done
  fail "The $1 tag is required."
}

# Prints the tags as a JSON array for the Resource Groups Tagging API's --tag-filters.
tag_filters_json() {
  local i
  for i in "${!tag_keys[@]}"; do
    jq -n --arg key "${tag_keys[$i]}" --arg value "${tag_values[$i]}" '{Key: $key, Values: [$value]}'
  done | jq -sc .
}

# Uploads ZIP_FILE to the S3 key $1.
upload_zip() {
  local s3_key="$1"
  require_input zipFile "$ZIP_FILE"
  [[ -f "$ZIP_FILE" ]] || fail "zipFile '$ZIP_FILE' does not exist."

  # The tag lets the bucket's lifecycle rules expire old artifacts.
  aws s3api put-object \
    --bucket "$BUCKET" \
    --key "$s3_key" \
    --body "$ZIP_FILE" \
    --tagging "allow-deletion-by-lifecycle-rule=true" > /dev/null
  echo "Uploaded $ZIP_FILE to s3://$BUCKET/$s3_key"
}

# Finds the single function matching all tags, points it at the S3 key $1 and waits for the update.
update_function() {
  local s3_key="$1" tag_filters functions function_count function_arn

  # Assigned separately from `local`, otherwise `local` would hide a failing command from `set -e`.
  tag_filters="$(tag_filters_json)"
  functions="$(aws resourcegroupstaggingapi get-resources \
    --resource-type-filters lambda:function \
    --tag-filters "$tag_filters" \
    --query 'ResourceTagMappingList[].ResourceARN' \
    --output json)"

  function_count="$(jq length <<< "$functions")"

  if [[ "$function_count" -ne 1 ]]; then
    fail "Expected exactly one Lambda function matching all supplied tags, but found $function_count."
  fi

  function_arn="$(jq -r '.[0]' <<< "$functions")"

  aws lambda update-function-code \
    --function-name "$function_arn" \
    --s3-bucket "$BUCKET" \
    --s3-key "$s3_key" \
    --query '{FunctionName: FunctionName, CodeSha256: CodeSha256}'

  aws lambda wait function-updated --function-name "$function_arn"
  echo "Updated $function_arn from s3://$BUCKET/$s3_key"
}

main() {
  local upload=false update=false arg stack stage app s3_key

  for arg in "$@"; do
    case "$arg" in
      --upload) upload=true ;;
      --update) update=true ;;
      *) fail "Unknown argument '$arg'. Expected --upload and/or --update." ;;
    esac
  done

  if [[ "$upload" == false && "$update" == false ]]; then
    fail "Pass --upload and/or --update."
  fi

  require_input tags "$TAGS"
  require_input bucket "$BUCKET"
  require_input fileName "$FILE_NAME"
  parse_tags

  # Separate assignments so a missing tag in any of them fails under `set -e`.
  stack="$(tag_value Stack)"
  stage="$(tag_value Stage)"
  app="$(tag_value App)"
  s3_key="$stack/$stage/$app/$FILE_NAME"

  if [[ "$upload" == true ]]; then
    upload_zip "$s3_key"
  fi
  if [[ "$update" == true ]]; then
    update_function "$s3_key"
  fi
}

main "$@"
