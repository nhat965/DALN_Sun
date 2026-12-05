# Thông báo giấy phép bên thứ ba

Danh sách lấy từ manifest cài đặt và package-lock của frontend và Node wrapper. Các gói lặp cùng phiên bản được gộp. Tên có nhiều phiên bản được giữ thành các dòng riêng. Toàn văn giấy phép và thông báo trong gói được giữ nguyên. Khi nhập vào repository, `ajv-LICENSE.txt` và `tslib-CopyrightNotice.txt.txt` được bỏ dòng trắng thừa ở cuối tệp; bản nguồn vẫn được giữ nguyên trong gói cài đặt và candidate trước đó. Các trường hợp tarball thiếu văn bản được ghi riêng và dẫn đến nguồn upstream đã pin khi có.

Font Be Vietnam Pro được phân phối dưới dạng WOFF/WOFF2 qua Fontsource. LICENSE ghi thông báo bản quyền của The Be Vietnam Pro Project Authors và toàn văn SIL Open Font License 1.1. OrbitControls thuộc gói Three.js. ECharts có NOTICE và toàn văn giấy phép D3 đi kèm. tslib có cả LICENSE và CopyrightNotice.

## Mã nguồn tham khảo và điều chỉnh

- Shadcn Admin, commit de00d9aecf83d50a2aba9770fdf25c4811b39281, MIT. Ứng viên ghi nguồn trong các tệp sidebar, hook mobile và các primitive điều khiển đã điều chỉnh. [Toàn văn MIT](third_party_licenses/satnaing__shadcn-admin-LICENSE.txt)
- deck.gl, commit ec398c75ebc205efde97463dea950b5f58f75ef5, MIT. Ứng viên điều chỉnh nguyên lý trail theo timestamp cho tọa độ mét. Bundle không nhập gói deck.gl hay dữ liệu mẫu. [Toàn văn MIT](third_party_licenses/visgl__deck.gl-LICENSE.txt)

## Frontend

| Gói | Phiên bản | Khai báo | Vai trò | Toàn văn |
| --- | --- | --- | --- | --- |
| `@floating-ui/core` | 1.8.0 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@floating-ui__core-LICENSE.txt) |
| `@floating-ui/dom` | 1.8.0 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@floating-ui__dom-LICENSE.txt) |
| `@floating-ui/react-dom` | 2.1.9 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@floating-ui__react-dom-LICENSE.txt) |
| `@floating-ui/utils` | 0.2.12 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@floating-ui__utils-LICENSE.txt) |
| `@fontsource/be-vietnam-pro` | 5.2.8 | OFL-1.1 | Trực tiếp | [LICENSE](third_party_licenses/@fontsource__be-vietnam-pro-LICENSE.txt) |
| `@radix-ui/primitive` | 1.1.3 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__primitive-LICENSE.txt) |
| `@radix-ui/react-arrow` | 1.1.7 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__react-arrow-LICENSE.txt) |
| `@radix-ui/react-compose-refs` | 1.1.2 | MIT | Gián tiếp | [LICENSE upstream](third_party_licenses/radix-ui-primitives-upstream-LICENSE.txt) · [revision npm](https://raw.githubusercontent.com/radix-ui/primitives/fcef0668a5c827e5a4baac405474d75680f9a4eb/LICENSE) |
| `@radix-ui/react-context` | 1.1.2 | MIT | Gián tiếp | [LICENSE upstream](third_party_licenses/radix-ui-primitives-upstream-LICENSE.txt) · [revision npm](https://raw.githubusercontent.com/radix-ui/primitives/fcef0668a5c827e5a4baac405474d75680f9a4eb/LICENSE) |
| `@radix-ui/react-dialog` | 1.1.15 | MIT | Trực tiếp | [LICENSE](third_party_licenses/@radix-ui__react-dialog-LICENSE.txt) |
| `@radix-ui/react-slot` | 1.2.3 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__react-slot-LICENSE.txt) |
| `@radix-ui/react-dismissable-layer` | 1.1.11 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__react-dismissable-layer-LICENSE.txt) |
| `@radix-ui/react-focus-guards` | 1.1.3 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__react-focus-guards-LICENSE.txt) |
| `@radix-ui/react-focus-scope` | 1.1.7 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__react-focus-scope-LICENSE.txt) |
| `@radix-ui/react-id` | 1.1.1 | MIT | Gián tiếp | [LICENSE upstream](third_party_licenses/radix-ui-primitives-upstream-LICENSE.txt) · [revision npm](https://raw.githubusercontent.com/radix-ui/primitives/fcef0668a5c827e5a4baac405474d75680f9a4eb/LICENSE) |
| `@radix-ui/react-popper` | 1.2.8 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__react-popper-LICENSE.txt) |
| `@radix-ui/react-portal` | 1.1.9 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__react-portal-LICENSE.txt) |
| `@radix-ui/react-presence` | 1.1.5 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__react-presence-LICENSE.txt) |
| `@radix-ui/react-primitive` | 2.1.3 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__react-primitive-LICENSE.txt) |
| `@radix-ui/react-separator` | 1.1.8 | MIT | Trực tiếp | [LICENSE](third_party_licenses/@radix-ui__react-separator-LICENSE.txt) |
| `@radix-ui/react-primitive` | 2.1.4 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__react-primitive-LICENSE.txt) |
| `@radix-ui/react-slot` | 1.2.4 | MIT | Trực tiếp | [LICENSE](third_party_licenses/@radix-ui__react-slot-LICENSE.txt) |
| `@radix-ui/react-tooltip` | 1.2.8 | MIT | Trực tiếp | [LICENSE](third_party_licenses/@radix-ui__react-tooltip-LICENSE.txt) |
| `@radix-ui/react-use-callback-ref` | 1.1.1 | MIT | Gián tiếp | [LICENSE upstream](third_party_licenses/radix-ui-primitives-upstream-LICENSE.txt) · [revision npm](https://raw.githubusercontent.com/radix-ui/primitives/fcef0668a5c827e5a4baac405474d75680f9a4eb/LICENSE) |
| `@radix-ui/react-use-controllable-state` | 1.2.2 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__react-use-controllable-state-LICENSE.txt) |
| `@radix-ui/react-use-effect-event` | 0.0.2 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__react-use-effect-event-LICENSE.txt) |
| `@radix-ui/react-use-escape-keydown` | 1.1.1 | MIT | Gián tiếp | [LICENSE upstream](third_party_licenses/radix-ui-primitives-upstream-LICENSE.txt) · [revision npm](https://raw.githubusercontent.com/radix-ui/primitives/fcef0668a5c827e5a4baac405474d75680f9a4eb/LICENSE) |
| `@radix-ui/react-use-layout-effect` | 1.1.1 | MIT | Gián tiếp | [LICENSE upstream](third_party_licenses/radix-ui-primitives-upstream-LICENSE.txt) · [revision npm](https://raw.githubusercontent.com/radix-ui/primitives/fcef0668a5c827e5a4baac405474d75680f9a4eb/LICENSE) |
| `@radix-ui/react-use-rect` | 1.1.1 | MIT | Gián tiếp | [LICENSE upstream](third_party_licenses/radix-ui-primitives-upstream-LICENSE.txt) · [revision npm](https://raw.githubusercontent.com/radix-ui/primitives/fcef0668a5c827e5a4baac405474d75680f9a4eb/LICENSE) |
| `@radix-ui/react-use-size` | 1.1.1 | MIT | Gián tiếp | [LICENSE upstream](third_party_licenses/radix-ui-primitives-upstream-LICENSE.txt) · [revision npm](https://raw.githubusercontent.com/radix-ui/primitives/fcef0668a5c827e5a4baac405474d75680f9a4eb/LICENSE) |
| `@radix-ui/react-visually-hidden` | 1.2.3 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@radix-ui__react-visually-hidden-LICENSE.txt) |
| `@radix-ui/rect` | 1.1.1 | MIT | Gián tiếp | [LICENSE upstream](third_party_licenses/radix-ui-primitives-upstream-LICENSE.txt) · [revision npm](https://raw.githubusercontent.com/radix-ui/primitives/fcef0668a5c827e5a4baac405474d75680f9a4eb/LICENSE) |
| `@tanstack/query-core` | 5.90.12 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@tanstack__query-core-LICENSE.txt) |
| `@tanstack/react-query` | 5.90.12 | MIT | Trực tiếp | [LICENSE](third_party_licenses/@tanstack__react-query-LICENSE.txt) |
| `@types/react` | 19.2.7 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@types__react-LICENSE.txt) |
| `@types/react-dom` | 19.2.3 | MIT | Gián tiếp | [LICENSE](third_party_licenses/@types__react-dom-LICENSE.txt) |
| `aria-hidden` | 1.2.6 | MIT | Gián tiếp | [LICENSE](third_party_licenses/aria-hidden-LICENSE.txt) |
| `class-variance-authority` | 0.7.1 | Apache-2.0 | Trực tiếp | [LICENSE](third_party_licenses/class-variance-authority-LICENSE.txt) |
| `clsx` | 2.1.1 | MIT | Trực tiếp | [license](third_party_licenses/clsx-license.txt) |
| `csstype` | 3.2.4 | MIT | Gián tiếp | [LICENSE](third_party_licenses/csstype-LICENSE.txt) |
| `detect-node-es` | 1.1.0 | MIT | Gián tiếp | [LICENSE](third_party_licenses/detect-node-es-LICENSE.txt) |
| `echarts` | 6.1.0 | Apache-2.0 | Trực tiếp | [LICENSE](third_party_licenses/echarts-LICENSE.txt) · [NOTICE](third_party_licenses/echarts-NOTICE.txt) · [licenses/LICENSE-d3](third_party_licenses/echarts-licenses-LICENSE-d3.txt) |
| `framer-motion` | 15.0.1 | MIT | Gián tiếp | [LICENSE.md](third_party_licenses/framer-motion-LICENSE.md.txt) |
| `get-nonce` | 1.0.1 | MIT | Gián tiếp | [LICENSE](third_party_licenses/get-nonce-LICENSE.txt) |
| `lucide-react` | 0.555.0 | ISC | Trực tiếp | [LICENSE](third_party_licenses/lucide-react-LICENSE.txt) |
| `motion` | 15.0.1 | MIT | Trực tiếp | [LICENSE.md](third_party_licenses/motion-LICENSE.md.txt) |
| `motion-dom` | 15.0.1 | MIT | Gián tiếp | [LICENSE.md](third_party_licenses/motion-dom-LICENSE.md.txt) |
| `motion-utils` | 15.0.0 | MIT | Gián tiếp | [LICENSE.md](third_party_licenses/motion-utils-LICENSE.md.txt) |
| `react` | 19.2.1 | MIT | Trực tiếp | [LICENSE](third_party_licenses/react-LICENSE.txt) |
| `react-dom` | 19.2.1 | MIT | Trực tiếp | [LICENSE](third_party_licenses/react-dom-LICENSE.txt) |
| `react-remove-scroll` | 2.7.2 | MIT | Gián tiếp | [LICENSE](third_party_licenses/react-remove-scroll-LICENSE.txt) |
| `react-remove-scroll-bar` | 2.3.8 | MIT | Gián tiếp | Thiếu toàn văn ở đúng revision. [MIT tham khảo từ upstream](third_party_licenses/react-remove-scroll-bar-reference-LICENSE.txt) |
| `react-style-singleton` | 2.2.3 | MIT | Gián tiếp | [LICENSE](third_party_licenses/react-style-singleton-LICENSE.txt) |
| `scheduler` | 0.27.0 | MIT | Gián tiếp | [LICENSE](third_party_licenses/scheduler-LICENSE.txt) |
| `tailwind-merge` | 3.5.0 | MIT | Trực tiếp | [LICENSE.md](third_party_licenses/tailwind-merge-LICENSE.md.txt) |
| `tailwindcss` | 4.2.2 | MIT | Trực tiếp | [LICENSE](third_party_licenses/tailwindcss-LICENSE.txt) |
| `three` | 0.187.0 | MIT | Trực tiếp | [LICENSE](third_party_licenses/three-LICENSE.txt) |
| `tslib` | 2.3.0 | 0BSD | Gián tiếp | [CopyrightNotice.txt](third_party_licenses/tslib-CopyrightNotice.txt.txt) · [LICENSE.txt](third_party_licenses/tslib-LICENSE.txt.txt) |
| `tw-animate-css` | 1.4.0 | MIT | Trực tiếp | [LICENSE](third_party_licenses/tw-animate-css-LICENSE.txt) |
| `use-callback-ref` | 1.3.3 | MIT | Gián tiếp | [LICENSE](third_party_licenses/use-callback-ref-LICENSE.txt) |
| `use-sidecar` | 1.1.3 | MIT | Gián tiếp | [LICENSE](third_party_licenses/use-sidecar-LICENSE.txt) |
| `zod` | 4.6.7 | MIT | Trực tiếp | [LICENSE](third_party_licenses/zod-LICENSE.txt) |
| `zrender` | 6.1.0 | BSD-3-Clause | Gián tiếp | [LICENSE](third_party_licenses/zrender-LICENSE.txt) |

## Node wrapper

| Gói | Phiên bản | Khai báo | Vai trò | Toàn văn |
| --- | --- | --- | --- | --- |
| `ajv` | 8.20.0 | MIT | Trực tiếp | [LICENSE](third_party_licenses/ajv-LICENSE.txt) |
| `fast-deep-equal` | 3.1.3 | MIT | Gián tiếp | [LICENSE](third_party_licenses/fast-deep-equal-LICENSE.txt) |
| `fast-uri` | 3.1.9 | BSD-3-Clause | Gián tiếp | [LICENSE](third_party_licenses/fast-uri-LICENSE.txt) |
| `json-schema-traverse` | 1.0.0 | MIT | Gián tiếp | [LICENSE](third_party_licenses/json-schema-traverse-LICENSE.txt) |
| `require-from-string` | 2.0.2 | MIT | Gián tiếp | [license](third_party_licenses/require-from-string-license.txt) |

## Giới hạn bằng chứng

Thông báo này gồm gói production theo lockfile, kể cả transitives kiểu dữ liệu hoặc mã có thể được tree-shake khỏi bundle. Các gói chỉ được đánh dấu dev không nằm trong bảng.

Chín tarball Radix UI thiếu tệp LICENSE riêng. npm metadata cùng trỏ tới revision fcef0668a5c827e5a4baac405474d75680f9a4eb và toàn văn LICENSE của revision đó được lưu đầy đủ.

Gói react-remove-scroll-bar@2.3.8 khai báo MIT trong npm manifest và lockfile. Tarball thiếu tệp giấy phép. Ba đường dẫn LICENSE, LICENSE.md và LICENSE.txt tại npm gitHead b3b1287aad81def2e2ae707274b74531b61ddbaf trả 404, API cây Git trả 422 và danh sách tag đã đọc thiếu 2.3.8. Đính kèm toàn văn LICENSE ở revision upstream quan sát 8ca9ba5ea52de03308fe8ced94f7b159a44d28ff để tham khảo. Toàn văn gắn đúng release vẫn chưa xác minh. [npm release metadata](https://registry.npmjs.org/react-remove-scroll-bar/2.3.8) · [Upstream LICENSE đã pin](https://raw.githubusercontent.com/theKashey/react-remove-scroll-bar/8ca9ba5ea52de03308fe8ced94f7b159a44d28ff/LICENSE)
