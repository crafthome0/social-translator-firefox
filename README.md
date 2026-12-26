# Social Translator (Firefox & Chrome)

[English](#english) · [한국어](#한국어)

## English

A browser extension that translates posts, messages, documents, and interface text such as menus, tabs, and buttons inline on 24 sites. It supports four engines: Google web translation (default, no API key), Google Cloud Translation (your API key), any OpenAI-compatible API (base URL, key, model), and ChatGPT Codex via OAuth2 device login.

### Supported sites

All 24 sites in the table below are on by default. Turn any site off in the popup; disabled sites and text kinds are left alone. The **메뉴·버튼** kind translates menus, tabs, and buttons and is on by default.

### Translation mode

- **Auto translate** (default): text on enabled sites is translated automatically, including new posts, content after navigation, and expanded posts.
- **Translate on click**: nothing is sent to the engine until you press the translate button. The button uses the same design as the original/translation toggle.

### Requirements

- Firefox 140 or later, or Chrome 138 or later
- Bun 1.x to build from source

### Build

```sh
bun install
bun run typecheck
bun test
bun run build --prod
bun run check-build
```

Two builds are generated: `dist/firefox/` and `dist/chrome/`. `bun run dev` rebuilds both when files change.

### Release ZIPs

Releases provide a Firefox ZIP and a Chrome ZIP. Download the ZIP for your browser, extract it to a folder, then load it:

- **Firefox**: open `about:debugging`, select **This Firefox**, click **Load Temporary Add-on**, and select `manifest.json` in the extracted Firefox ZIP folder.
- **Chrome**: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the extracted Chrome ZIP folder.

### Load in Firefox

1. Open `about:debugging` in Firefox and select **This Firefox**.
2. Click **Load Temporary Add-on** and select `dist/firefox/manifest.json`.
3. Reload a supported site tab.
4. Open **Social Translator** from the toolbar to choose the language, engine, and sites.

Firefox removes temporary add-ons when it restarts. After changing code, rebuild, reload the extension in `about:debugging`, and reload the site tab. A permanently installable extension must be [signed by Mozilla](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/).

### Load in Chrome

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the `dist/chrome` folder.
3. Reload a supported site tab.
4. Open **Social Translator** from the toolbar.

After changing code, rebuild and press the reload button for the extension in `chrome://extensions`.

### Translation engines

- **Google web translation**: default, needs no key, uses an undocumented endpoint, and may be rate-limited or change without notice.
- **Google Cloud Translation**: enter a Cloud Translation v2 API key.
- **OpenAI-compatible API**: enter a base URL (for example `https://api.openai.com/v1` or `http://localhost:11434/v1`), an optional API key, and a model. Press **모델 불러오기** beside the model field to grant optional host permission for that exact origin when needed and load `GET {baseURL}/models`; pick a model from the list or type the model name directly. The button still grants permission when the server has no model list. The **추론 강도** select under the model sends `reasoning_effort`; its first option, **기본값**, omits the field. Options are limited to values confirmed in OpenAI's API docs and `openai/codex` (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`), and follow the model list's supported-effort metadata when present. The key is bound to the exact origin (scheme, host, and port) it was entered for; if you change the base URL, the stored key is cleared and must be entered again. `http://` addresses send the API key unencrypted. In Firefox the extension overrides the default MV3 CSP so plain-`http://` addresses are not upgraded to `https://`.
- **ChatGPT Codex (OAuth2)**: press **로그인**, grant access to `auth.openai.com` and `chatgpt.com`, open the verification page, and enter the shown code. This uses the device authorization flow from [openai/codex](https://github.com/openai/codex) because a browser extension cannot open the CLI's localhost callback server. Tokens are stored only in the extension's IndexedDB vault (unreadable by content scripts), refreshed one request at a time, and deleted and revoked on logout. The default model is `gpt-6.3-astra` (the first model in `openai/codex`'s `models.json` at the time of writing) and can be edited in the popup. Its **추론 강도** select sends `reasoning.effort` (or omits it for **기본값**) using the same verified options.

Only the engine you choose receives text. If it fails or hits a rate limit, the original text stays visible and the text is not sent to another engine. If the server or model rejects the chosen effort, the popup shows the error. The cache is keyed by engine, model, and effort (and base URL for the OpenAI-compatible engine).

### Privacy and permissions

- Text from sites you enable and choose to translate is sent to the selected engine: Google, the OpenAI-compatible base URL you entered, or `chatgpt.com` for Codex.
- Settings are stored in `browser.storage.sync`. API keys and Codex OAuth tokens are stored only in an IndexedDB vault inside the extension origin (unreadable by content scripts; older `storage.local` copies are migrated on first read) and are never placed in sync settings, page content, or logs. The OpenAI-compatible key is sent only to the origin it was saved for.
- The manifest requests `storage` and host permissions only for the two Google endpoints. Optional host permissions (`https://*/*`, `http://*/*`) are requested at runtime only for the exact origin you enter or for `auth.openai.com` and `chatgpt.com` when starting Codex login. Content scripts match only the supported sites; there is no `<all_urls>` and no `tabs` permission. The one Alipay wildcard entry (`https://*.alipay.com/*`, which also broadens the install-time host warning to `alipay.com`) is narrowed by `include_globs` to `https://cashier*.alipay.com/*` for numbered cashier hosts; `cashier.alipay.com` is excluded from that entry so it is injected once.
- Firefox `data_collection_permissions`: `personalCommunications` (messages and mail), `websiteContent` (posts and documents), `authenticationInfo` (API keys and OAuth tokens sent to the selected engine), and `financialAndPaymentInfo` (payment screen text).

### Supported URLs

| Site | URLs |
| --- | --- |
| Discord | `https://discord.com/*` |
| X | `https://x.com/*` |
| Notion | `https://www.notion.so/*`, `https://notion.so/*`, `https://app.notion.com/*`, `https://*.notion.site/*` |
| GitHub | `https://github.com/*` |
| Telegram Web | `https://web.telegram.org/*` |
| Telegraph | `https://telegra.ph/*` |
| Douyin | `https://www.douyin.com/*` |
| Xiaohongshu | `https://www.xiaohongshu.com/*`, `https://www.rednote.com/*` |
| bilibili | `https://www.bilibili.com/*`, `https://t.bilibili.com/*`, `https://passport.bilibili.com/*`, `https://account.bilibili.com/*`, `https://space.bilibili.com/*` |
| Tencent | `https://news.qq.com/*`, `https://new.qq.com/*`, `https://www.qq.com/*` |
| Toutiao | `https://www.toutiao.com/*`, `https://m.toutiao.com/*`, `https://sso.toutiao.com/*` |
| Weibo | `https://weibo.com/*`, `https://www.weibo.com/*`, `https://weibo.cn/*`, `https://www.weibo.cn/*`, `https://m.weibo.cn/*`, `https://passport.weibo.com/*`, `https://account.weibo.com/*` |
| Baidu Tieba | `https://tieba.baidu.com/*`, `https://passport.baidu.com/*` |
| Weixin / QQ Web | `https://wx.qq.com/*`, `https://wx2.qq.com/*`, `https://wx8.qq.com/*`, `https://web.wechat.com/*`, `https://web.weixin.qq.com/*`, `https://mp.weixin.qq.com/*` |
| Tencent Docs | `https://docs.qq.com/*` |
| Zhihu | `https://www.zhihu.com/*`, `https://zhihu.com/*`, `https://zhuanlan.zhihu.com/*` |
| Taobao | `https://*.taobao.com/*`, `https://cashier.alipay.com/*`, `https://excashier.alipay.com/*`, `https://cashier*.alipay.com/*` (numbered cashier hosts) |
| JD | `https://*.jd.com/*` |
| Niconico | `https://www.nicovideo.jp/*`, `https://nicovideo.jp/*`, `https://live.nicovideo.jp/*`, `https://account.nicovideo.jp/*` |
| Yahoo Japan (News, Search, front page) | `https://www.yahoo.co.jp/*`, `https://yahoo.co.jp/*`, `https://news.yahoo.co.jp/*`, `https://search.yahoo.co.jp/*`, `https://login.yahoo.co.jp/*`, `https://accounts.yahoo.co.jp/*` |
| Mail.ru | `https://e.mail.ru/*`, `https://mail.ru/*`, `https://news.mail.ru/*`, `https://id.mail.ru/*`, `https://account.mail.ru/*` |
| VK | `https://vk.com/*`, `https://m.vk.com/*`, `https://vk.ru/*`, `https://m.vk.ru/*`, `https://id.vk.com/*`, `https://id.vk.ru/*` |
| Dzen | `https://dzen.ru/*`, `https://www.dzen.ru/*`, `https://passport.yandex.ru/*` |
| vc.ru | `https://vc.ru/*` |

Numbered `cashier*.alipay.com` hosts are injected through a separate manifest entry with `matches: ["https://*.alipay.com/*"]` and `include_globs: ["https://cashier*.alipay.com/*"]`; `cashier.alipay.com` is excluded from that entry because the exact URL is already in the main entry.

## 한국어

24개 사이트의 글과 메시지, 문서, 메뉴·탭·버튼 같은 화면 글자를 원문 자리에서 번역하는 브라우저 확장 기능입니다. 번역 엔진은 Google 웹 번역(기본, 키 불필요), Google Cloud Translation(본인 API 키), OpenAI 호환 API(기본 URL, 키, 모델), ChatGPT Codex(OAuth2 기기 로그인)를 지원합니다.

### 지원 사이트

아래 표의 24개 사이트 모두 기본 켜짐입니다. 팝업에서 사이트별로 끌 수 있으며, 끈 사이트와 글 종류는 번역하지 않습니다. **메뉴·버튼** 종류는 메뉴·탭·버튼 글자를 번역하며 기본 켜짐입니다.

### 번역 방식

- **자동 번역**(기본): 켠 사이트의 글을 새로 뜨는 글, 화면 이동 뒤 글, 펼친 글까지 자동으로 번역합니다.
- **누를 때만 번역**: 번역 버튼을 누르기 전에는 글을 번역 엔진으로 보내지 않습니다. 버튼은 기존 원문/번역 전환 버튼과 같은 디자인입니다.

### 요구 사항

- Firefox 140 이상 또는 Chrome 138 이상
- 소스에서 빌드할 때 Bun 1.x

### 빌드

```sh
bun install
bun run typecheck
bun test
bun run build --prod
bun run check-build
```

`dist/firefox/`와 `dist/chrome/` 두 빌드가 생성됩니다. `bun run dev`는 파일이 바뀔 때 둘 다 다시 빌드합니다.

### 릴리스 ZIP

릴리스에는 Firefox ZIP과 Chrome ZIP이 각각 있습니다. 사용하는 브라우저의 ZIP을 내려받아 폴더에 압축을 푼 뒤 불러옵니다.

- **Firefox**: `about:debugging`에서 **This Firefox**를 선택하고 **Load Temporary Add-on**을 눌러 압축을 푼 Firefox ZIP 폴더의 `manifest.json`을 선택합니다.
- **Chrome**: `chrome://extensions`에서 **개발자 모드**를 켜고 **압축해제된 확장 프로그램을 로드**를 눌러 압축을 푼 Chrome ZIP 폴더를 선택합니다.

### Firefox에서 사용

1. Firefox 주소창에 `about:debugging`을 입력하고 **This Firefox**를 선택합니다.
2. **Load Temporary Add-on**을 누르고 `dist/firefox/manifest.json`을 선택합니다.
3. 지원 사이트 탭을 새로고침합니다.
4. 도구 모음의 **Social Translator**를 열어 번역 언어, 엔진, 사이트를 설정합니다.

임시로 불러온 확장 기능은 Firefox를 다시 시작하면 제거됩니다. 코드를 바꾼 뒤에는 다시 빌드하고 `about:debugging`에서 확장 기능을 새로고침한 다음, 사이트 탭도 새로고침하세요. 일반 설치용 확장 기능은 [Mozilla의 서명](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/)을 받아야 합니다.

### Chrome에서 사용

1. `chrome://extensions`를 열고 **개발자 모드**를 켭니다.
2. **압축해제된 확장 프로그램을 로드**를 누르고 `dist/chrome` 폴더를 선택합니다.
3. 지원 사이트 탭을 새로고침합니다.
4. 도구 모음의 **Social Translator**를 엽니다.

코드를 바꾼 뒤에는 다시 빌드하고 `chrome://extensions`에서 확장 기능의 새로고침 버튼을 누르세요.

### 번역 엔진

- **Google 웹 번역**: 기본 엔진이며 키가 필요 없습니다. 비공식 엔드포인트를 사용하므로 속도 제한이나 서비스 변경의 영향을 받을 수 있습니다.
- **Google Cloud Translation**: Cloud Translation v2 API 키를 입력합니다.
- **OpenAI 호환 API**: 기본 URL(예: `https://api.openai.com/v1`, `http://localhost:11434/v1`), API 키(선택), 모델을 입력합니다. **모델 불러오기**를 눌러 입력한 주소의 정확한 origin에만 선택적 호스트 권한을 허용하고 `GET {baseURL}/models` 목록을 불러와 모델을 고를 수 있으며, 목록을 불러오지 못하면 지금처럼 직접 입력합니다. 모델 목록이 없는 서버에서도 이 버튼으로 번역 권한을 받을 수 있습니다. 모델 아래 **추론 강도** 선택은 `reasoning_effort`를 보내며, 첫 값인 **기본값**은 이 필드를 보내지 않습니다. 선택지는 OpenAI 공식 문서와 `openai/codex`에서 확인한 값(`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`)만 쓰고, 모델 목록에 지원 강도 정보가 있으면 그에 맞춥니다. API 키는 입력한 정확한 origin(스킴·호스트·포트)에 묶이며, 기본 URL을 바꾸면 저장된 키를 지우고 다시 입력해야 합니다. `http://` 주소는 API 키가 암호화되지 않은 채 전송됩니다. Firefox에서는 기본 MV3 CSP를 재정의해 `http://` 주소가 `https://`로 강제 승격되지 않게 합니다.
- **ChatGPT Codex (OAuth2)**: **로그인**을 누르고 `auth.openai.com`과 `chatgpt.com` 접근을 허용한 뒤 인증 페이지에서 표시된 코드를 입력합니다. 브라우저 확장 기능은 CLI의 localhost 콜백 서버를 열 수 없어 [openai/codex](https://github.com/openai/codex)의 기기 인증 흐름을 사용합니다. 토큰은 확장 origin의 IndexedDB 보관소(콘텐츠 스크립트에서 읽을 수 없음)에만 저장하고 갱신은 한 번에 하나만 실행하며 로그아웃 시 삭제하고 서버에서도 폐기합니다. 기본 모델은 `gpt-6.3-astra`(작성 시점 `openai/codex` `models.json`의 첫 모델)이며 팝업에서 바꿀 수 있습니다. 같은 **추론 강도** 선택은 `reasoning.effort`를 보내며 **기본값**이면 보내지 않습니다.

사용자가 고른 엔진으로만 글을 보냅니다. 실패하거나 한도에 걸리면 원문을 그대로 두고 다른 엔진으로 보내지 않습니다. 서버나 모델이 고른 추론 강도를 거부하면 팝업에 오류를 표시합니다. 캐시는 엔진, 모델, 추론 강도(OpenAI 호환 엔진은 기본 URL 포함)별로 나뉩니다.

### 개인정보 및 권한

- 사용자가 켜고 번역하기로 한 사이트의 글은 선택한 엔진(Google, 입력한 OpenAI 호환 주소, Codex의 경우 `chatgpt.com`)으로 전송됩니다.
- 설정은 `browser.storage.sync`에 저장합니다. API 키와 Codex OAuth 토큰은 확장 origin의 IndexedDB 보관소(콘텐츠 스크립트에서 읽을 수 없음, 이전 `storage.local` 값은 첫 읽기 시 이전)에만 저장하며 동기화 설정, 페이지 내용, 로그에 넣지 않습니다. OpenAI 호환 API 키는 저장한 origin으로만 전송합니다.
- 매니페스트 권한은 `storage`와 Google 엔드포인트 두 곳의 호스트 권한뿐입니다. 선택적 호스트 권한(`https://*/*`, `http://*/*`)은 사용자가 입력한 정확한 origin 또는 Codex 로그인 시작 시 `auth.openai.com`과 `chatgpt.com`에만 실행 중 요청합니다. 콘텐츠 스크립트는 지원 사이트만 일치하며 `<all_urls>`와 `tabs` 권한은 없습니다. 번호 붙은 Alipay 결제 호스트를 위한 와일드카드 항목 하나(`https://*.alipay.com/*`, 설치 시 `alipay.com` 호스트 권한 안내가 넓어짐)는 `include_globs`로 `https://cashier*.alipay.com/*`까지 좁혔고, `cashier.alipay.com`은 중복 주입을 막기 위해 이 항목에서 제외합니다.
- Firefox `data_collection_permissions`: `personalCommunications`(메시지·메일), `websiteContent`(게시물·문서), `authenticationInfo`(선택한 엔진으로 보내는 API 키·OAuth 토큰), `financialAndPaymentInfo`(결제 화면 글).

### 지원 주소

| 사이트 | 주소 |
| --- | --- |
| Discord | `https://discord.com/*` |
| X | `https://x.com/*` |
| Notion | `https://www.notion.so/*`, `https://notion.so/*`, `https://app.notion.com/*`, `https://*.notion.site/*` |
| GitHub | `https://github.com/*` |
| Telegram Web | `https://web.telegram.org/*` |
| Telegraph | `https://telegra.ph/*` |
| Douyin | `https://www.douyin.com/*` |
| Xiaohongshu | `https://www.xiaohongshu.com/*`, `https://www.rednote.com/*` |
| bilibili | `https://www.bilibili.com/*`, `https://t.bilibili.com/*`, `https://passport.bilibili.com/*`, `https://account.bilibili.com/*`, `https://space.bilibili.com/*` |
| Tencent | `https://news.qq.com/*`, `https://new.qq.com/*`, `https://www.qq.com/*` |
| Toutiao | `https://www.toutiao.com/*`, `https://m.toutiao.com/*`, `https://sso.toutiao.com/*` |
| Weibo | `https://weibo.com/*`, `https://www.weibo.com/*`, `https://weibo.cn/*`, `https://www.weibo.cn/*`, `https://m.weibo.cn/*`, `https://passport.weibo.com/*`, `https://account.weibo.com/*` |
| Baidu Tieba | `https://tieba.baidu.com/*`, `https://passport.baidu.com/*` |
| Weixin / QQ Web | `https://wx.qq.com/*`, `https://wx2.qq.com/*`, `https://wx8.qq.com/*`, `https://web.wechat.com/*`, `https://web.weixin.qq.com/*`, `https://mp.weixin.qq.com/*` |
| Tencent Docs | `https://docs.qq.com/*` |
| Zhihu | `https://www.zhihu.com/*`, `https://zhihu.com/*`, `https://zhuanlan.zhihu.com/*` |
| Taobao | `https://*.taobao.com/*`, `https://cashier.alipay.com/*`, `https://excashier.alipay.com/*`, `https://cashier*.alipay.com/*` (번호 붙은 결제 호스트) |
| JD | `https://*.jd.com/*` |
| Niconico | `https://www.nicovideo.jp/*`, `https://nicovideo.jp/*`, `https://live.nicovideo.jp/*`, `https://account.nicovideo.jp/*` |
| Yahoo Japan(News, Search, 첫 화면) | `https://www.yahoo.co.jp/*`, `https://yahoo.co.jp/*`, `https://news.yahoo.co.jp/*`, `https://search.yahoo.co.jp/*`, `https://login.yahoo.co.jp/*`, `https://accounts.yahoo.co.jp/*` |
| Mail.ru | `https://e.mail.ru/*`, `https://mail.ru/*`, `https://news.mail.ru/*`, `https://id.mail.ru/*`, `https://account.mail.ru/*` |
| VK | `https://vk.com/*`, `https://m.vk.com/*`, `https://vk.ru/*`, `https://m.vk.ru/*`, `https://id.vk.com/*`, `https://id.vk.ru/*` |
| Dzen | `https://dzen.ru/*`, `https://www.dzen.ru/*`, `https://passport.yandex.ru/*` |
| vc.ru | `https://vc.ru/*` |

번호 붙은 `cashier*.alipay.com` 호스트는 별도 매니페스트 항목의 `matches: ["https://*.alipay.com/*"]`와 `include_globs: ["https://cashier*.alipay.com/*"]`로 주입합니다. `cashier.alipay.com`은 이미 기본 항목에 있어 중복 주입을 막기 위해 이 항목에서 제외합니다.
