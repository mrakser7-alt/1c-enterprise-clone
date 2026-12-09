---
title: Демонстрация
---

# Демонстрационный сценарий «Пульс»

Сценарий рассчитан на 5–7 минут. Он использует только демонстрационные записи.

## Публичная витрина

Откройте [демо на GitHub Pages](https://mrakser7-alt.github.io/1c-enterprise-clone/). Витрина работает без входа: можно перейти по разделам «Обзор», «Номенклатура», «Склад», «Продажи», «Закупки», «Финансы», «Отчёты» и «Контрагенты», поискать товар, открыть окно оформления продажи и посмотреть адаптивную навигацию на узком экране. Действия витрины не записываются в базу и после перезагрузки не сохраняются.

## Локальный API и SQLite

Из корня репозитория перед стартом задайте собственный JWT-секрет длиной от 32 символов и учётные данные первого администратора (пароль от 12 символов). Команда `npm run dev` запускает frontend и backend вместе. Не используйте учётные данные из публичных примеров.

```bash
export JWT_SECRET="$(openssl rand -base64 48)"
export ADMIN_EMAIL="admin@example.test"
export ADMIN_PASSWORD="change-this-to-your-own-private-password"
npm install
npm run dev
```

Без `DATABASE_URL` API создаёт локальную SQLite-базу с тестовым каталогом, складами и контрагентами. В отдельном терминале получите JWT:

```bash
curl -s http://localhost:4000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\"}"
```

Скопируйте значение `token` из JSON в переменную `TOKEN`, затем выполните:

```bash
export TOKEN="<JWT из ответа входа>"
curl -s http://localhost:4000/api/auth/me -H "Authorization: Bearer $TOKEN"
curl -s http://localhost:4000/api/products -H "Authorization: Bearer $TOKEN"
curl -s http://localhost:4000/api/stock -H "Authorization: Bearer $TOKEN"
curl -s 'http://localhost:4000/api/reports' -H "Authorization: Bearer $TOKEN"
```

Для документной операции получите ID существующих клиента, товара и склада из `/partners?type=client`, `/products` и `/warehouses`, затем отправьте продажу:

```bash
curl -s http://localhost:4000/api/sales \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"clientId":1,"warehouseId":1,"items":[{"productId":1,"quantity":1,"discount":0}]}'
```

Откройте ответ, отметьте номер продажи и изменившийся остаток; запрос на `/movements` покажет движение `sale`. Если выбранного товара недостаточно, API вернёт `409` и остаток не изменит.

## Порядок показа преподавателю

1. Начните с публичной витрины и отметьте, что она предназначена для знакомства с интерфейсом.
2. Покажите поиск по каталогу и карточки остатков с подсветкой минимального количества.
3. Перейдите к локальному API: продемонстрируйте вход, Bearer JWT и проверку `/auth/me`.
4. Покажите создание закупки и проведение поступления. Повторное проведение должно вернуть `409`.
5. Проведите продажу с небольшим количеством, затем покажите движение и остаток. Попробуйте количество выше доступного и покажите отказ без списания.
6. Зарегистрируйте частичную оплату, покажите долг и отчёт за текущий период.
7. Покажите перемещение между двумя складами и сверку инвентаризации.
8. Завершите ER-схемой, API-справкой и командами запуска.

Подробные поля и ограничения запросов см. в [справке REST API](https://mrakser7-alt.github.io/1c-enterprise-clone/api/), устройство БД — в [ER-диаграмме](https://mrakser7-alt.github.io/1c-enterprise-clone/er-diagram/).
