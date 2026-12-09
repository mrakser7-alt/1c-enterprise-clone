---
title: ER-диаграмма
---

# ER-диаграмма базы данных

Схема соответствует `backend/prisma/schema.prisma` и PostgreSQL-миграции. `*` — много записей; `0..1` — необязательная связь.

```mermaid
erDiagram
  USER {
    int id PK
    string email UK
    string name
    string password_hash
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
    int client_id FK
    int warehouse_id FK
    string status
    float total
    float paid_amount
    datetime created_at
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

  PRODUCT ||--o{ STOCK : balances
  WAREHOUSE ||--o{ STOCK : stores
  PARTNER o|--o{ SALE : client
  WAREHOUSE ||--o{ SALE : fulfills
  SALE ||--|{ SALE_ITEM : contains
  PRODUCT ||--o{ SALE_ITEM : sold
  SALE ||--o{ SALE_PAYMENT : paid_by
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

## Замечания о связях

- `Product.category` хранит имя категории строкой. API проверяет, что категория создана, но PostgreSQL не задаёт для этого поля внешний ключ.
- `Partner` хранит клиентов и поставщиков вместе; тип проверяется API при создании продажи/закупки. Связи `Sale.clientId` и `Purchase.supplierId` ссылаются на `Partner.id`.
- `FinanceOperation.document` — текстовая ссылка на номер документа, не внешний ключ. Приём оплаты продажи создаёт связанную по номеру финансовую операцию.
- Строки `Stock` имеют составной первичный ключ `(product_id, warehouse_id)`. Количество не может быть отрицательным по бизнес-правилам API.
- Удаление связанных записей ограничено внешними ключами; товар исключается из каталога через `active = false`.
