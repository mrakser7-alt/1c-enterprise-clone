---
title: REST API
---

# REST API «Пульс»

Базовый адрес локального API: `http://localhost:4000/api`. Все ответы — JSON, кроме успешного удаления (`204 No Content`). В PostgreSQL время сериализуется в ISO 8601; SQLite возвращает текст `YYYY-MM-DD HH:mm:ss`. Публичная GitHub Pages-версия — демонстрационная витрина: она не подключена к API и не сохраняет действия.

## Авторизация

Все маршруты, кроме `GET /health` и `POST /auth/login`, требуют JWT в заголовке:

```http
Authorization: Bearer <token>
```

Токен выдаётся на 8 часов. Первый администратор создаётся при запуске, когда заданы `ADMIN_EMAIL` и `ADMIN_PASSWORD` (не менее 12 символов). Новые пользователи создаются только администратором.

Роли в колонке доступа указаны внутренними именами: `admin`, `director`, `accountant`, `manager`, `storekeeper`.

| Роль | Общие полномочия |
|---|---|
| `admin` | Все операции, управление пользователями и удаление справочников |
| `director` | Просмотр и управление справочниками, складом, продажами, закупками, финансами и отчётами |
| `accountant` | Финансы, отчёты, контрагенты, продажи и платежи; чтение каталога и закупок |
| `manager` | Продажи, закупки, каталог, клиенты, остатки и отчёты |
| `storekeeper` | Каталог, склады, поступления, остатки, перемещения и инвентаризации |

Каждый маршрут дополнительно проверяет точный список ролей, приведённый ниже.

## Ошибки

Ошибки возвращают `{ "error": "описание" }`. Основные статусы: `400` — неверные поля, фильтр или связанная запись; `401` — отсутствует или недействителен токен; `403` — роль не имеет доступа; `404` — запись/маршрут не найден; `409` — конфликт уникальности, недостаточный остаток, повторное проведение или конкурентное изменение; `413` — тело запроса больше 1 МБ; `500` — внутренняя ошибка; `503` — база данных недоступна для проверки состояния/показателей.

## Маршруты

### Состояние и учётные записи

| Метод и путь | Доступ | Вход | Успех |
|---|---|---|---|
| `GET /health` | Публичный | — | `{ status, service, database }`; при недоступности БД — `503` |
| `POST /auth/login` | Публичный | `{ email, password }` | `{ token, user: { id, name, email, role } }` |
| `GET /auth/me` | Любой авторизованный | — | `{ userId, email, role }` из JWT |
| `GET /auth/users` | `admin` | — | Список учётных записей без паролей и хешей |
| `POST /auth/users` | `admin` | `{ email, name, password, role }` | `201`; возвращает `{ id, email, name, role }` |

Список `GET /auth/users` содержит `id`, `email`, `name`, `role`, `active`, `createdAt`; пароль и его хеш не возвращаются. Для `POST /auth/users`: email должен быть корректным (до 254 символов), имя — 2–100 символов, пароль — 12–200 символов, роль — одно из пяти значений выше. Email при входе сравнивается без учёта регистра. Повторный email возвращает `409`.

### Справочники

#### Категории

| Метод и путь | Доступ | Вход / результат |
|---|---|---|
| `GET /categories` | `admin`, `director`, `manager`, `storekeeper` | Список `{ id, name }`, сортировка по имени |
| `POST /categories` | `admin`, `director`, `manager` | `{ name }`; имя 2–80 символов; успех `201` |
| `PATCH /categories/:id` | `admin`, `director`, `manager` | `{ name }`; успех возвращает `{ id, name }` |
| `DELETE /categories/:id` | `admin` | `204`; `404`, если категории нет; `409`, если в ней есть активные товары |

#### Склады

| Метод и путь | Доступ | Вход / результат |
|---|---|---|
| `GET /warehouses` | `admin`, `director`, `accountant`, `manager`, `storekeeper` | Список `{ id, name, address, responsible }`; бухгалтеру справочник нужен для оформления закупки |
| `POST /warehouses` | `admin`, `director`, `storekeeper` | `{ name, address, responsible }`; успех `201` |
| `PATCH /warehouses/:id` | `admin`, `director`, `storekeeper` | Полный объект `{ name, address, responsible }` |
| `DELETE /warehouses/:id` | `admin` | `204`; используется только для склада без ссылок в документах |

Имя — 2–120 символов, адрес — 2–240, ответственное лицо — 2–100.

#### Товары

| Метод и путь | Доступ | Вход / результат |
|---|---|---|
| `GET /products` | Все пять ролей | Активные товары: `id`, `sku`, `name`, `category`, `unit`, `purchase_price`, `sale_price`, `min_stock`, `active`, общий `stock` |
| `POST /products` | `admin`, `director`, `manager` | `{ sku, name, category, unit?, purchase_price, sale_price, min_stock? }`; успех `201` |
| `PATCH /products/:id` | `admin`, `director`, `manager` | Одно или несколько тех же полей; пустой объект запрещён |
| `DELETE /products/:id` | `admin`, `director` | Мягкое удаление: товар архивируется и исключается из активного каталога; ответ `204` |

Артикул — 2–40 символов; имя — 2–160; категория — 2–80 и должна существовать; единица — 1–16 (по умолчанию `шт.`); цены — конечные числа от 0; `min_stock` — целое число от 0.

#### Контрагенты

| Метод и путь | Доступ | Вход / результат |
|---|---|---|
| `GET /partners?type=client` | `admin`, `director`, `manager`, `accountant` | Список клиентов; фильтр `type` также принимает `supplier`; без фильтра — все |
| `POST /partners` | `admin`, `director`, `manager`, `accountant` | `{ type, name, inn?, phone?, email? }`; успех `201` |
| `PATCH /partners/:id` | `admin`, `director`, `manager`, `accountant` | Полный объект контрагента |
| `DELETE /partners/:id` | `admin`, `director` | `204`; запись, участвующую в документе, удалить нельзя |

`type`: `client` или `supplier`; имя — 2–160 символов; ИНН — до 12; телефон — до 32; email — корректный адрес либо пустая строка.

### Обзор и отчётность

| Метод и путь | Доступ | Результат |
|---|---|---|
| `GET /dashboard` | `admin`, `director`, `accountant`, `manager` | `{ metrics: { revenue, profit, stockValue, lowStock }, salesByDay: [{ day, value }] }`; значения строятся по данным хранилища |
| `GET /reports?from=YYYY-MM-DD&to=YYYY-MM-DD` | `admin`, `director`, `accountant`, `manager` | Продажи за период, оплата/долг, дневная выручка, остатки по складам и популярные товары |

Параметры `from` и `to` необязательны; по умолчанию берётся текущий календарный месяц. Даты включают весь указанный календарный день. Начало не может быть позже окончания. Ответ `/reports` содержит `period`, `summary` (`salesCount`, `revenue`, `received`, `debt`, `averageCheck`), `revenueByDay`, `stockSummary`, `stockByWarehouse`, `stock`, `popularProducts` (до 10 позиций).

### Остатки и движения

| Метод и путь | Доступ | Результат |
|---|---|---|
| `GET /stock` | `admin`, `director`, `manager`, `storekeeper` | Строки товара и склада: `productId`, `sku`, `name`, `category`, `warehouseId`, `warehouse`, `quantity`, `minStock`, `purchasePrice` |
| `GET /movements?type=&productId=&warehouseId=&from=&to=&limit=&offset=` | `admin`, `director`, `manager`, `storekeeper` | `{ items, total, limit, offset }`; сортировка от новых к старым |
| `GET /transfers` | `admin`, `director`, `manager`, `storekeeper` | Перемещения с обеими площадками и товарными строками |
| `POST /transfers` | `admin`, `director`, `storekeeper` | `{ sourceWarehouseId, destinationWarehouseId, items: [{ productId, quantity }] }`; успех `201` |
| `GET /inventory-counts` | `admin`, `director`, `manager`, `storekeeper` | История сверок с ожидаемым, фактическим количеством и расхождением |
| `POST /inventory-counts` | `admin`, `director`, `storekeeper` | `{ warehouseId, items: [{ productId, countedQuantity }] }`; успех `201` |

Тип движения: `receipt`, `sale`, `transfer`, `inventory`. Числовые фильтры должны быть положительными целыми. Даты — `YYYY-MM-DD`. `limit` по умолчанию 50, ограничен диапазоном 1–200; `offset` по умолчанию 0. Перемещение: 1–200 строк, количество — целое 1–1 000 000, товар не может повторяться, склады должны отличаться. Инвентаризация: 1–500 строк, фактическое количество — целое 0–1 000 000, товар не может повторяться. Проведение атомарно.

`GET /transfers` возвращает массив `{ id, number, sourceWarehouseId, sourceWarehouse, destinationWarehouseId, destinationWarehouse, status, createdAt, items: [{ productId, product, quantity }] }`. `POST /transfers` возвращает `201` и созданный документ с `items`. `GET /inventory-counts` возвращает массив `{ id, number, warehouseId, warehouse, status, createdAt, items: [{ productId, product, expectedQuantity, countedQuantity, difference }] }`. `POST /inventory-counts` возвращает `201` и те же поля для созданной сверки.

### Закупки и продажи

| Метод и путь | Доступ | Вход / результат |
|---|---|---|
| `GET /purchases` | Все пять ролей | Список закупок, поставщиков, складов и строк |
| `POST /purchases` | `admin`, `director`, `manager`, `accountant` | `{ supplierId, warehouseId, items: [{ productId, quantity, price }] }`; создаёт черновик, `201` |
| `POST /purchases/:id/receive` | `admin`, `director`, `manager`, `storekeeper` | Пустое тело; проводит черновик, увеличивает остаток и записывает движения; повторное проведение — `409` |
| `GET /sales` | `admin`, `director`, `manager`, `accountant` | Список продаж с `total`, `paidAmount`, `debt`, `paymentStatus` |
| `POST /sales` | `admin`, `director`, `manager` | `{ clientId, warehouseId, status?, initialPayment?, paymentMethod?, items: [{ productId, quantity, discount? }] }`; успех `201` |
| `POST /sales/:id/complete` | `admin`, `director`, `manager` | Проводит черновик, проверяет остаток, списывает товар и записывает движение; повторное проведение — `409` |
| `GET /sales/:id/payments` | `admin`, `director`, `accountant`, `manager` | История платежей: `id`, `amount`, `method`, `reference`, `createdAt` |
| `POST /sales/:id/payments` | `admin`, `director`, `manager`, `accountant` | `{ amount, method, reference? }`; добавляет оплату; успех `201` |

В закупке 1–200 строк, количество — целое 1–1 000 000, цена — конечное число от 0. Поставщик должен иметь тип `supplier`. В продаже должно быть 1 или больше товарных строк; количество — положительное целое, скидка — 0–100%, повтор товара в строках запрещён. `status` — `draft` или `completed`, по умолчанию `completed`. Черновик сохраняет цены и состав, не меняет остатки и не принимает оплату. `POST /sales/:id/complete` проводит только черновик и одной транзакцией проверяет наличие, списывает товар и записывает движения. Проведённую продажу повторно провести нельзя. `initialPayment` — число от 0 и не выше суммы продажи; в черновике допускается только 0; `paymentMethod`: `cash`, `card`, `transfer`. Продажу нельзя провести при недостаточном остатке. Платёж должен быть положительным, не может превысить текущий долг; его метод — `cash`, `card` или `transfer`, `reference` — до 100 символов.

`GET /purchases` возвращает массив закупок: `{ id, number, supplierId, supplier, warehouseId, warehouse, status, total, createdAt, receivedAt, items: [{ productId, product, quantity, price }] }`. `POST /purchases` возвращает `201` с `{ id, number, supplierId, warehouseId, status: "draft", total, items }`. Приёмка возвращает `{ id, number, status: "received", receivedItems }`.

`GET /sales` возвращает массив `{ id, number, clientId, client, warehouseId, warehouse, status, total, paidAmount, debt, paymentStatus, createdAt }`. `status` обозначает ход заказа (`draft` или `completed`), а `paymentStatus` — `unpaid`, `partially_paid` или `paid`. До проведения у черновика `debt` равен 0: это ещё не требование к покупателю. `POST /sales` возвращает `201` с `{ id, number, status, total, paidAmount, debt, paymentStatus }`; проведение черновика возвращает тот же объект со статусом `completed`. `GET /sales/:id/payments` возвращает массив `{ id, amount, method, reference, createdAt }`; добавление оплаты возвращает `201` с `{ id, saleId, amount, paidAmount, debt, paymentStatus }`. `GET /finances` возвращает до 50 последних строк `{ id, type, category, amount, description, document, createdAt }`, где `type` — `income` или `expense`.

`POST /finances` позволяет роли `admin`, `director` или `accountant` записать расход: `{ "category": "Логистика", "amount": 2500, "description": "Доставка товара", "document": "Счёт 001" }`. Тип операции всегда `expense`, сумма должна быть положительной. Доходы автоматически формируются при регистрации оплаты продажи, чтобы не учитывать одну оплату дважды.

### Примеры

Получить токен:

```bash
curl -s http://localhost:4000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.test","password":"<пароль из окружения>"}'
```

Создать закупку (подставьте реальные ID из своего локального справочника):

```bash
curl -s http://localhost:4000/api/purchases \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"supplierId":1,"warehouseId":1,"items":[{"productId":1,"quantity":3,"price":1000}]}'
```

Маршруты ограничены авторизацией и ролью; для рабочего запуска используйте HTTPS перед reverse proxy и храните секреты вне репозитория.
