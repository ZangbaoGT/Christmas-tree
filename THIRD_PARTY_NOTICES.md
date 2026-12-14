# 第三方资源与许可说明 / Third-Party Notices

本项目在 **[moleculemmeng020425/christmas-tree](https://github.com/moleculemmeng020425/christmas-tree)** 的基础上做了较大幅度的二次开发。
下面把「哪些东西是谁的」列清楚，发布到 GitHub 前请先看完第 4 节。

---

## 1. 上游项目（基础代码）

| 项 | 说明 |
|---|---|
| 仓库 | https://github.com/moleculemmeng020425/christmas-tree |
| 上游声明 | 上游 README 末尾写有 `MIT License. Feel free to use and modify for your own holiday celebrations!`，但**仓库里没有 LICENSE 文件**，GitHub 也未识别出许可证 |
| 本仓库处理 | 已补充正式的 [LICENSE](LICENSE)，在 MIT 正文前保留上游署名 |

> 说明：README 中的 MIT 声明在社区里通常被视为有效的授权意图，但缺少 LICENSE 文件在严格意义上不够规范。
> 如果你能联系到原作者，建议请对方补一个 LICENSE 文件，或在你的仓库 README 里显式写明「基于 xxx 的 MIT 授权二次开发」。

**本仓库新增/重写的部分**（这些代码由本项目自己编写）：

- 梦幻特效层：`LightRibbons` / `Fireworks` / `Nebula` / `Snow` / `BokehLights` / `TreeGlitter` / `TreeAura` / `GroundGlow`
- 挂饰系统：`makeBauble` / `makeBell` / `makeGift` / `makeStarOrnament` / `makeCandyCane` / `makeSnowflake` / `makeBonbon` + 合并几何工具
- HUD 界面层：`src/index.css` 与 `App.tsx` 中的 `.hud-*` 结构
- 桌面启动部分：`server.ps1`、`启动圣诞树.vbs`、`launcher/`（图标生成、C# 启动器方案）、`tools/`（调试脚本）

---

## 2. 运行时依赖（会被打包进 `www/assets`）

| 包 | 版本 | 许可证 | 版权 |
|---|---|---|---|
| react | 18.3.1 | MIT | Meta Platforms, Inc. |
| react-dom | 18.3.1 | MIT | Meta Platforms, Inc. |
| three | 0.169.0 | MIT | three.js authors |
| @react-three/fiber | 8.18.0 | MIT | Paul Henschel / pmndrs |
| @react-three/drei | 9.122.0 | MIT | pmndrs |
| @react-three/postprocessing | 2.19.1 | MIT | pmndrs |
| postprocessing（间接依赖） | 6.x | Zlib | vanruesc |
| maath | 0.10.8 | MIT | pmndrs |
| uuid | 11.1.1 | MIT | uuid contributors |
| @mediapipe/tasks-vision | 0.10.35 | **Apache-2.0** | Google LLC |

全部为宽松许可证，可商用、可再发布。**唯一需要额外动作的是 Apache-2.0 的 MediaPipe**：
分发时需保留其许可证与版权声明（本文件即起到声明作用；若你要正式发布，建议在页脚或 README 里也提一句）。

## 3. 构建期依赖（不会进入产物）

`vite`、`typescript`（Apache-2.0）、`eslint` 全家桶、`@vitejs/plugin-react`、`@types/*` 等，均为 MIT / Apache-2.0，仅在本地构建时使用，不进 `dist`。

---

## 4. 打包进 `www` 的第三方素材

| 资源 | 来源 | 许可证 | 备注 |
|---|---|---|---|
| `public/mediapipe/wasm/*` | `@mediapipe/tasks-vision` npm 包内的 WASM 运行时 | Apache-2.0 | 从依赖包中原样复制 |
| `public/mediapipe/gesture_recognizer.task` | Google MediaPipe 预训练手势识别模型 | Apache-2.0 | 从 `storage.googleapis.com/mediapipe-models` 下载 |
| `public/hdri/dikhololo_night_1k.hdr` | Poly Haven 的 HDRI，由 `pmndrs/drei-assets` 分发（drei 的 `Environment preset="night"` 默认用的就是它） | **CC0**（Poly Haven） | `pmndrs/drei-assets` 仓库本身没挂 LICENSE，但 HDRI 原始出处是 Poly Haven，CC0 可自由使用、无需署名 |
| `public/favicon.svg`、`launcher/tree.ico`、`launcher/tree_256.png` | 本项目生成（`launcher/make_icon.py`） | 随本项目 | — |
| `public/photos/*.jpg` | 本仓库自有（原作者本人的照片，由同一张原图裁切为 3 种构图） | 随本项目（CC 不适用，保留所有权利） | 已在发布前替换为自有照片，不再使用上游示例人像 |

---

## 5. 发布状态（已处理）

1. **示例照片已替换** ✅
   `public/photos/` 已换成仓库作者本人的照片：同一张原图裁切出 3 种构图 + 暗角，
   生成 32 个文件（`top.jpg` + `1~31.jpg`），每张 768×768、约 44 KB。
   上传前请自行确认你有权使用这些照片（这是你自己的照片，通常没问题）。

2. **版权人已填写** ✅
   [LICENSE](LICENSE) 第一行已写成 `Copyright (c) 2026 ZangbaoGT · https://github.com/ZangbaoGT`。

3. **上游署名** ✅
   LICENSE 与 README 都保留了 `moleculemmeng020425/christmas-tree` 的署名。

---

## 6. 其它说明

- 项目没有打包任何字体文件，UI 使用的是系统字体（Segoe UI / PingFang SC 等）和 `Georgia` 衬线体。
- 没有使用任何来自 Shadertoy / CodePen 等站点的现成 shader；`src/App.tsx` 中的 shader 为原项目自带或本项目编写。
- 图标、启动器、调试脚本均为本项目原创。
- 若你后续引入了新的第三方素材（音乐、模型、贴图），请同步补充到本文件。
