<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# screenshots

Gasho.Epic のこのブランチには、sub PR の本文に貼るスクリーンショットだけを置きます（[#839](https://github.com/4rtofl/Gasho.Epic/issues/839)・[#841](https://github.com/4rtofl/Gasho.Epic/issues/841)）。エージェントのセッションは、CLI から GitHub の user-attachments に画像を上げられないので、ここに置いて、コミットを固定した URL を貼ります。

- main とは歴史をつなぎません。main にマージしません
- 置き場所は `<リポジトリ>/<PR の番号>/<名前>` です（例：`Gasho.Web/271/home.png`）。どのリポジトリの PR の画像も、ここに置きます
- 足すだけです。消さない・書き換えない・force push しない。同じ名前の画像がもうあれば、別の名前で置きます
- 置くのは、main の `scripts/shots/push.ts` で行います。画像（PNG・JPEG・GIF・WebP、5 MB まで）だけを置き、本文に貼る Markdown を出します

```sh
node scripts/shots/push.ts --repo Gasho.Web --pr 271 home.png=ホームの画面 grant-dialog.png
```

- 貼る URL は、push したコミットに固定したもの（`https://raw.githubusercontent.com/4rtofl/Gasho.Epic/<コミットの SHA>/<置き場所>`）です。ブランチ名の入った URL は使いません
- 画像のライセンスは、REUSE.toml のとおり MPL-2.0 です。本文は main の LICENSES/MPL-2.0.txt にあります
