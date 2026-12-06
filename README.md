# Gasho.Epic

Gasho のポリレポを submodule として 1 か所にまとめ、複数のリポジトリにまたがる変更を、このリポジトリの Issue で管理します。

## submodule

| パス | リポジトリ | 中身 |
|---|---|---|
| `Gasho.Daemon` | [4rtofl/Gasho.Daemon](https://github.com/4rtofl/Gasho.Daemon) | Rust の gasho-daemon |
| `Gasho.Hub` | [4rtofl/Gasho.Hub](https://github.com/4rtofl/Gasho.Hub) | gasho-hub（Gasho サーバー）と protocol |
| `Gasho.Web` | [4rtofl/Gasho.Web](https://github.com/4rtofl/Gasho.Web) | 画面、プラグインの SDK、E2E |
| `Gasho.Mobile` | [4rtofl/Gasho.Mobile](https://github.com/4rtofl/Gasho.Mobile) | Kotlin Multiplatform の iOS・Android アプリ |
| `Gasho.GPUI` | [4rtofl/Gasho.GPUI](https://github.com/4rtofl/Gasho.GPUI) | GPUI のネイティブアプリ |
| `Gasho.Plugins` | [4rtofl/Gasho.Plugins](https://github.com/4rtofl/Gasho.Plugins) | Gasho のプラグイン |

旧モノレポの [4rtofl/Gasho](https://github.com/4rtofl/Gasho) は、最後にアーカイブするので入れていません。構成の経緯は [#2](https://github.com/4rtofl/Gasho.Epic/issues/2) にあります。

## 取ってくる

```sh
git clone --recurse-submodules https://github.com/4rtofl/Gasho.Epic.git
```

clone 済みなら、`git submodule update --init` で、このリポジトリが指すコミットに合わせます。

## Issue の分け方

- 変更は、どのリポジトリのものでも、1 つのリポジトリの中で閉じるものでも、このリポジトリの Issue から始めます（[#6](https://github.com/4rtofl/Gasho.Epic/issues/6)）。各リポジトリには Issue を立てません
- このリポジトリの Issue が親になり、各リポジトリでの作業を sub-issue としてつなぎます。sub-issue は、トリアージの bot（下の「Issue のトリアージ」）が立てます。順番と、どのリポジトリが先に入るかは、親の Issue に書きます
- 他のリポジトリの Issue は、`4rtofl/Gasho.Hub#1` のように、リポジトリ名をつけて書きます。`#1` だけだと、このリポジトリの Issue を指します

## Issue のトリアージ

Issue は、テンプレート（「変更の提案」「不具合」）から立てます。`triage` のラベルが付くと、bot（Gasho Triage。[`.github/workflows/triage.yml`](.github/workflows/triage.yml)）が、Issue と各リポジトリの README などを Claude に読ませて、次をします。

- 変更の大きさを決めて、`bump:major`・`bump:minor`・`bump:patch` のどれかと、Issue type を付ける
- 変更が要るリポジトリごとに sub-issue を立て、この Issue につなぐ。sub-issue にも同じ `bump:*` を付ける。すでに sub-issue があるリポジトリには、立てない
- 決めきれないときは、sub-issue を立てずに、コメントで聞く

やり直すときは、`triage` を外して付け直します。bot が動くのは、このリポジトリで triage 以上の権限がある人が `triage` を付けたときだけです。それ以外の人が立てた Issue は、メンテナーが付け直すのを待ちます。

人が `bump:*` を付けたら、bot はそれを上書きしません。開いている sub-issue のラベルも、それに合わせます。

## submodule の更新

submodule は、追加したときや最後に更新したときのコミットを指したままです。各リポジトリの最新に追いつかせ続けることはしません。このリポジトリの submodule が指すのは、「この組み合わせで揃っている」と確かめたコミットです。

### bot が更新する

トリアージを通った（`bump:*` が付いた）親の Issue は、bot（[`.github/workflows/epic.yml`](.github/workflows/epic.yml)）が submodule を更新します。

- sub-issue が立った・閉じた（PR が main に入って閉じたときも）・開き直したときは、そのリポジトリの `epic-notify.yml` が、このリポジトリに知らせます
- bot は、ブランチ `epic/<親の番号>` に、submodule をその PR のマージのコミットに進めるコミットを置き、PR を開きます。PR には `Closes #<親の番号>` と、sub-issue ごとのチェックリストが付きます。同じリポジトリに sub-issue が 2 つ以上あれば、最後に入ったコミットを指します
- PR のステータス `epic-acceptance` は、数に入る sub-issue がすべて、各リポジトリの main に入った PR で閉じると通ります。not planned で閉じた sub-issue は数えません。main のルールセットが `epic-acceptance` を求めるので、通るまでマージできません。`epic/` 以外のブランチの PR には、CI が終わったあとに、bot が `epic-acceptance` を success で付けます
- sub-issue は、各リポジトリの PR に `Closes 4rtofl/Gasho.Hub#1` のように書いて閉じます。main に入った PR なしで閉じた sub-issue（手で閉じた・main に直接 push したコミットで閉じた・duplicate で閉じた）があると、`epic-acceptance` は通りません。やめた作業は not planned で閉じます
- `epic/<親の番号>` のブランチは bot が作り直すので、手で push しません
- GitHub には、sub-issue を親につないだとき・外したときに動くきっかけがありません。すでにある Issue を手で親につないだときは、bot が 10 分ごとに見直して拾います（Cloudflare の Worker が、10 分ごとに「Epic」を起動します。4rtofl/Gasho の [`infra/release-trigger`](https://github.com/4rtofl/Gasho/tree/main/infra/release-trigger)）。すぐにやり直すなら、Actions の「Epic」を手で動かします

### 手で更新するとき

- 各リポジトリでリリースしたとき（タグを打ったとき）。リリースしたコミットを指すように更新します
- `bump:*` の付いていない親の Issue（bot を入れる前の Epic など）の作業が、関わるリポジトリのすべてで main に入ったとき
- 上のどちらでもなくても、調べものなどで新しいコードが要るときは、手元で `git submodule update --remote` してかまいません。ただし、コミットするのは上の 2 つのときだけにします

### 守ること

- 指すのは、各リポジトリの main に入ったコミットだけにします。作業中のブランチのコミットは指しません
- submodule の中のコードは、ここで直してコミットしません。直すときは、そのリポジトリで PR を出します
- submodule を足す・外すときは、このリポジトリに Issue を立てて決めてからにします

### 手で更新するやり方

```sh
git switch -c update-submodules
git submodule update --remote Gasho.Hub Gasho.Web   # 更新するものだけを指定する
git diff --submodule=log                            # 取りこむコミットを確かめる
git commit -am "submodule を更新する: Gasho.Hub・Gasho.Web"
```

コミットの本文と PR には、更新した理由（親の Issue の番号か、リリースの版）を書きます。main には直接 push せず、PR にします。
