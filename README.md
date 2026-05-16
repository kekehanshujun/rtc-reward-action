# RTC Reward Action

Award RTC tokens automatically when a pull request is merged.

```yaml
name: RTC reward

on:
  pull_request:
    types: [closed]

jobs:
  reward:
    if: github.event.pull_request.merged == true
    runs-on: ubuntu-latest
    steps:
      - uses: kekehanshujun/rtc-reward-action@v1
        with:
          node-url: https://50.28.86.131
          amount: 5
          wallet-from: project-fund
          admin-key: ${{ secrets.RTC_ADMIN_KEY }}
```

## What It Does

- Reads the recipient wallet from `wallet`, the pull request body, or a `.rtc-wallet` file in the contributor branch.
- Sends a RustChain admin transfer through `POST /wallet/transfer`.
- Posts a confirmation comment on the merged pull request.
- Supports `dry-run: true` for safe workflow testing.
- Exposes outputs for the resolved wallet, amount, pending ID, and transfer hash.

## Wallet Discovery

The action checks sources in this order:

1. `wallet` input.
2. PR body text containing either an `RTC...` address or a line such as `RTC wallet: my-wallet-id`.
3. `.rtc-wallet` in the pull request head commit.

Example `.rtc-wallet`:

```text
RTC02811ff5e2bb4bb4b95eee44c5429cd9525496e7
```

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `node-url` | yes | | RustChain node URL. |
| `amount` | yes | `5` | RTC amount to award. |
| `wallet-from` | yes | | Source wallet/miner ID. |
| `admin-key` | yes | | Admin key for `POST /wallet/transfer`. Not needed for dry runs. |
| `repo-token` | no | `${{ github.token }}` | Token for comments and `.rtc-wallet` reads. |
| `dry-run` | no | `false` | Validate and comment without transferring RTC. |
| `wallet` | no | | Explicit recipient wallet override. |
| `wallet-file` | no | `.rtc-wallet` | Wallet file path in the PR head. |

## Dry Run

```yaml
- uses: kekehanshujun/rtc-reward-action@v1
  with:
    node-url: https://50.28.86.131
    amount: 1
    wallet-from: project-fund
    admin-key: dry-run
    dry-run: true
```

Dry runs still resolve the wallet and post a PR comment, but the RustChain transfer is skipped.

## Security Notes

Store `RTC_ADMIN_KEY` as a repository secret. The action masks the admin key and GitHub token before doing any work and never prints transfer credentials.
