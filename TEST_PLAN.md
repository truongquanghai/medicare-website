# Kế hoạch & báo cáo kiểm thử hộp trắng — MediCare

## 1. Phạm vi và kỹ thuật

Kiểm thử hộp trắng dựa trên cấu trúc mã nguồn. Mỗi test được thiết kế từ việc đọc code để phủ:

| Kỹ thuật | Áp dụng ở đâu |
| --- | --- |
| Phủ câu lệnh / nhánh (statement / branch) | Mọi file trong `backend/src` đạt 100% dòng, nhánh, hàm |
| Phủ điều kiện (condition coverage) | `isSlotInPast` (`<` / `===` / `<=`), `isAppointmentParticipant` (3 vế `\|\|`), `authorize` (`req.user?.role`), `getErrorMessage` |
| Phân tích giá trị biên (boundary value) | 6 / 72 ký tự mật khẩu, 1000 ký tự lý do khám, 120 ký tự `q`, khung giờ cuối ca, 29/30/59 phút, `JWT_SECRET` 31/32 ký tự, hạn mức 30/31 yêu cầu |
| Phủ đường đi của luồng điều khiển | `createAppointment` (6 điểm thoát), `updateAppointmentStatus` (7 điểm thoát), `updateRecord`/`deleteRecord` |
| Ma trận trạng thái | `canTransition` 5×5, `canRoleSetStatus` 3×5 (kiểm tra đủ từng ô) |
| Kiểm thử bảo mật cấu trúc | Danh sách bảng cho phép, mass-assignment, `alg=none`, vai trò lấy từ DB, tham số hóa SQL, escape `LIKE` |
| Kiểm tra chéo frontend ↔ backend | Mọi nút hành động trên giao diện đều được backend chấp nhận và ngược lại |

**Cách cô lập:** `pool.query` của MySQL được thay bằng bản giả (`tests/whitebox/helpers.js`) nên **không cần MySQL**.
Test API gửi HTTP thật tới app Express chạy trên cổng ngẫu nhiên, đi qua đủ helmet → cors → route → validator → controller → errorHandler.
Test ghi lại SQL và tham số được gửi xuống DB để khẳng định logic (ví dụ `UPDATE ... AND status = ?`).

## 2. Cách chạy

```bash
cd backend  && npm test                 # 358 test
cd backend  && npm run test:coverage    # kèm báo cáo độ phủ cho src/
cd frontend && npm test                 # 58 test
```

Yêu cầu Node.js >= 22.3 (dùng `node:test` và `--experimental-test-coverage`). Không cần cài thêm thư viện.

## 3. Bản đồ test ↔ mã nguồn

| File test | Số test | Module được kiểm thử |
| --- | --- | --- |
| `backend/tests/whitebox/constants.test.js` | 44 | `constants/appointment.js` |
| `backend/tests/whitebox/schedule.whitebox.test.js` | 67 | `utils/schedule.js` |
| `backend/tests/whitebox/utils-middleware.test.js` | 29 | `utils/*`, `middleware/auth.js`, `errorHandler.js`, `validate.js` |
| `backend/tests/whitebox/slotService.test.js` | 7 | `services/slotService.js` |
| `backend/tests/whitebox/env.test.js` | 9 | `config/env.js` |
| `backend/tests/whitebox/api.app.test.js` | 6 | `app.js`, `routes/index.js` |
| `backend/tests/whitebox/api.auth.register.test.js` | 22 | `auth.routes.js` (register), `auth.controller.js` |
| `backend/tests/whitebox/api.auth.session.test.js` | 10 | login, `/me`, `/profile` |
| `backend/tests/whitebox/api.rate-limit.test.js` | 3 | `credentialsLimiter` |
| `backend/tests/whitebox/api.catalog.test.js` | 25 | `catalog.routes.js`, `catalog.controller.js`, `doctor.controller.js` |
| `backend/tests/whitebox/api.appointments.test.js` | 54 | `appointment.routes.js`, `appointment.controller.js` |
| `backend/tests/whitebox/api.admin.test.js` | 69 | `admin.routes.js`, `adminTables.js`, `admin.controller.js` |
| `frontend/tests/format.test.js` | 40 | `utils/format.js`, `text.js`, `errors.js` |
| `frontend/tests/session.test.js` | 8 | `auth/session.js` (kể cả localStorage bị chặn) |
| `frontend/tests/constants.test.js` | 10 | `constants/appointment.js`, `routes.js`, đối chiếu với backend |

(Hai file test có sẵn của dự án — `appointmentRules.test.js`, `schedule.test.js` — được giữ nguyên.)

## 4. Kết quả

- Backend: 358 test — 354 đạt, 0 lỗi, 4 `todo` (xem mục 5).
- Độ phủ `backend/src`: **100% dòng / 100% nhánh / 100% hàm**.
- Frontend (hàm thuần): 58 test, tất cả đạt.
- **Kiểm tra chất lượng test bằng chèn lỗi (mutation spot-check):** 16 lỗi cố ý chèn vào mã nguồn (đổi `<=` thành `<`, bỏ `AND status = ?`, bỏ phân quyền admin, cho đăng ký tự chọn vai trò, không băm mật khẩu, …) — **16/16 bị phát hiện**.

## 5. Lỗi phát hiện được (đánh dấu `todo` trong test, không làm đỏ bộ test)

1. **Thông báo lỗi tiếng Anh `"Invalid value"`** khi trường thiếu hoặc sai kiểu (họ tên, email, mật khẩu, và cùng mẫu ở `reason`, `q`…).
   Nguyên nhân: `.withMessage()` chỉ gắn vào validator đứng ngay trước nó; `isString()` không có thông báo riêng.
   Sửa: thêm `.withMessage(...)` ngay sau `isString()` hoặc đặt `.bail()`.
   Test: `api.auth.register.test.js` (3 test).
2. **Giờ khám dạng `HH:MM:SS` bị từ chối.** `TIME_PATTERN` chấp nhận `08:30:00`, nhưng `createAppointment` so khớp khung giờ bằng `===` với `08:30` nên trả 400 "ngoài giờ làm việc".
   Sửa: chuẩn hóa bằng `trimSeconds(time)` trước khi so khớp, hoặc siết `TIME_PATTERN` ở route đặt lịch chỉ nhận `HH:MM`.
   Test: `api.appointments.test.js` (1 test).

Ghi chú khi đọc code (chưa có test): đăng nhập với email không tồn tại không chạy bcrypt nên thời gian phản hồi ngắn hơn đáng kể so với sai mật khẩu — có thể dùng để dò email.

## 6. Ngoài phạm vi / giới hạn

- Component React (`*.jsx`), `useAsync`, `AuthProvider`, `ProtectedRoute` chưa được kiểm thử: cần thêm Vitest + React Testing Library + jsdom (cần cài gói).
- `seed.js` và `schema.sql` (ràng buộc UNIQUE `uq_doctor_slot`, cột sinh `active_slot`) cần MySQL thật; test hiện giả lập lỗi `ER_DUP_ENTRY` chứ không chạy ràng buộc thật.
- Chưa kiểm thử tải/đồng thời thật và kiểm thử giao diện đầu-cuối (E2E).
