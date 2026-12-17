---
title: ER-диаграмма
---

# ER-диаграмма базы данных

Модель собрана по [схеме Prisma](../backend/prisma/schema.prisma) и [миграциям PostgreSQL](../backend/prisma/migrations). Диаграмма отображается [в репозитории на GitHub](https://github.com/mrakser7-alt/1c-enterprise-clone/blob/main/docs/er-diagram.md). Сплошные линии соответствуют внешним ключам, пунктирные показывают связи по текстовому полю.

```mermaid
erDiagram
  USER {
    int id PK
    string email UK
    string name
    string password_hash
    int auth_version
    enum role
    boolean active
    datetime created_at
  }
  CATEGORY {
    int id PK
    string name UK
    datetime created_at
  }
  PRODUCT {
    int id PK
    string sku UK
    string name
    string category
    string unit
    float purchase_price
    float sale_price
    int min_stock
    boolean active
    datetime created_at
  }
  WAREHOUSE {
    int id PK
    string name
    string address
    string responsible
  }
  STOCK {
    int product_id PK, FK
    int warehouse_id PK, FK
    int quantity
  }
  PARTNER {
    int id PK
    enum type
    string name
    string inn
    string phone
    string email
  }
  SALE {
    int id PK
    string number UK
    int revision
    int client_id FK
    int warehouse_id FK
    string status
    float total
    float paid_amount
    datetime created_at
    datetime completed_at
  }
  SALE_ITEM {
    int id PK
    int sale_id FK
    int product_id FK
    int quantity
    float price
    float discount
  }
  SALE_PAYMENT {
    int id PK
    int sale_id FK
    float amount
    enum method
    string reference
    datetime created_at
  }
  PURCHASE {
    int id PK
    string number UK
    int revision
    int supplier_id FK
    int warehouse_id FK
    string status
    float total
    datetime created_at
    datetime received_at
  }
  PURCHASE_ITEM {
    int id PK
    int purchase_id FK
    int product_id FK
    int quantity
    float price
  }
  MOVEMENT {
    int id PK
    enum type
    int product_id FK
    int warehouse_id FK
    int quantity
    string document
    string reason
    datetime created_at
  }
  STOCK_TRANSFER {
    int id PK
    string number UK
    int source_warehouse_id FK
    int destination_warehouse_id FK
    string status
    datetime created_at
  }
  STOCK_TRANSFER_ITEM {
    int id PK
    int transfer_id FK
    int product_id FK
    int quantity
  }
  INVENTORY_COUNT {
    int id PK
    string number UK
    int warehouse_id FK
    string status
    datetime created_at
  }
  INVENTORY_COUNT_ITEM {
    int id PK
    int inventory_count_id FK
    int product_id FK
    int expected_quantity
    int counted_quantity
    int difference
  }
  FINANCE_OPERATION {
    int id PK
    enum type
    string category
    float amount
    string description
    string document
    datetime created_at
  }

  CATEGORY o|..o{ PRODUCT : category_name
  PRODUCT ||--o{ STOCK : balances
  WAREHOUSE ||--o{ STOCK : stores
  PARTNER o|--o{ SALE : client
  WAREHOUSE ||--o{ SALE : fulfills
  SALE ||--|{ SALE_ITEM : contains
  PRODUCT ||--o{ SALE_ITEM : sold
  SALE ||--o{ SALE_PAYMENT : paid_by
  SALE o|..o{ FINANCE_OPERATION : document_number
  PARTNER ||--o{ PURCHASE : supplier
  WAREHOUSE ||--o{ PURCHASE : receives
  PURCHASE ||--|{ PURCHASE_ITEM : contains
  PRODUCT ||--o{ PURCHASE_ITEM : ordered
  PRODUCT ||--o{ MOVEMENT : tracked
  WAREHOUSE ||--o{ MOVEMENT : records
  WAREHOUSE ||--o{ STOCK_TRANSFER : source
  WAREHOUSE ||--o{ STOCK_TRANSFER : destination
  STOCK_TRANSFER ||--|{ STOCK_TRANSFER_ITEM : contains
  PRODUCT ||--o{ STOCK_TRANSFER_ITEM : moved
  WAREHOUSE ||--o{ INVENTORY_COUNT : counted_at
  INVENTORY_COUNT ||--|{ INVENTORY_COUNT_ITEM : contains
  PRODUCT ||--o{ INVENTORY_COUNT_ITEM : counted
```

## Как читать схему

- `Product.category` хранит имя категории. При создании и изменении товара API проверяет справочник, при переименовании категории обновляет карточки. Товар без остатка и незавершённых заказов можно архивировать через поле `active`. Прошлые документы сохраняются.
- В `Partner` находятся и клиенты, и поставщики. Тип контрагента проверяется при записи документа. Для новой продажи обязателен клиент. В старых записях поле `client_id` может быть пустым.
- Пара `(product_id, warehouse_id)` определяет запись в `Stock`. Она показывает фактическое количество сейчас. `Movement` хранит изменение со знаком. По номеру `document` можно найти документ-основание. При списании в журнале дополнительно сохраняется `reason`.
- При проведении продажи заполняется `completed_at`, при поступлении — `received_at`. Черновики не влияют на остатки. Поле `revision` защищает от перезаписи чужих изменений.
- У одной продажи может быть несколько строк `SalePayment`. Каждая оплата создаёт поступление в `FinanceOperation`. Они связаны с продажей по номеру в `document`. Расходы вводятся отдельно.
- Сотрудники хранятся в `User`. Поле `auth_version` меняется при обновлении роли или доступа. Сервер сверяет его с версией в JWT.

В [SQLite](../backend/src/ledger/schema.ts) используются те же предметные таблицы. В браузере есть дополнительная таблица `browser_sessions` с отпечатком ключа, ссылкой на сотрудника, ролью и временем окончания сеанса. Для каждого локального предприятия в IndexedDB хранится своя база.
