# エージェントへの決まり

Gasho.Epic で作業するエージェント（Claude Code・Codex など）が守ることです。`CLAUDE.md` は、このファイルを読み込むだけです。

## Issue

- 変更は、どのリポジトリのものでも、このリポジトリの Issue から始めます。各リポジトリでの作業は、トリアージの bot が sub-issue として立てます（README の「Issue の分け方」）
- Issue に取りかかるときは、作業を始める前に、作業する sub-issue に自分を Assign し、Status を「In progress」にします。親の Issue（Gasho.Epic の Issue）も、最初の sub-issue に取りかかるときに、同じようにします

```sh
gh issue edit <番号> -R 4rtofl/<リポジトリ> --add-assignee @me
gh api graphql \
  -f query='mutation($issue: ID!) { setIssueStatus(input: {issueId: $issue, statusId: "IS_kgAE"}) { clientMutationId } }' \
  -f issue="$(gh issue view <番号> -R 4rtofl/<リポジトリ> --json id -q .id)"
```

`IS_kgAE` は「In progress」の ID です（値は組織 4rtofl で共通）。決まりの元は [Gasho.Epic の README の「Issue を担当する」](https://github.com/4rtofl/Gasho.Epic#issue-を担当する) です。
