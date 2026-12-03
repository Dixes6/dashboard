from datetime import datetime, timedelta, timezone

import psycopg
from fastapi.testclient import TestClient

from tests.conftest import _login, sync_test_url


def test_clients_unauthorized(client: TestClient):
    client.cookies.clear()
    res = client.get("/api/clients")
    assert res.status_code == 401


def test_create_and_get_client(client: TestClient, test_user):
    _login(client, test_user)

    # Телефон передаётся в произвольном формате, должен нормализоваться
    res = client.post(
        "/api/clients",
        json={
            "name": "Анна Смирнова",
            "phone": "+7 (912) 345-67-89",
            "notes": "Любит нюдовые оттенки",
        },
    )
    assert res.status_code == 201
    created = res.json()
    assert created["name"] == "Анна Смирнова"
    assert created["phone"] == "79123456789"
    assert created["notes"] == "Любит нюдовые оттенки"
    assert created["visits_count"] == 0
    assert created["total_earned"] == 0

    # Получение по ID
    get_res = client.get(f"/api/clients/{created['id']}")
    assert get_res.status_code == 200
    assert get_res.json() == created


def test_patch_and_delete_client(client: TestClient, test_user):
    _login(client, test_user)

    res = client.post(
        "/api/clients",
        json={"name": "Елена", "phone": "89001112233"},
    )
    assert res.status_code == 201
    client_id = res.json()["id"]

    # Обновление
    patch_res = client.patch(
        f"/api/clients/{client_id}",
        json={"name": "Елена Прекрасная", "phone": "+7 900 222-33-44"},
    )
    assert patch_res.status_code == 200
    updated = patch_res.json()
    assert updated["name"] == "Елена Прекрасная"
    assert updated["phone"] == "79002223344"

    # Мягкое удаление
    del_res = client.delete(f"/api/clients/{client_id}")
    assert del_res.status_code == 200

    # Клиент больше не отдаётся по ID
    get_res = client.get(f"/api/clients/{client_id}")
    assert get_res.status_code == 404

    # Проверяем в БД: строка физически на месте, но deleted_at заполнен
    with psycopg.connect(sync_test_url) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT deleted_at FROM clients WHERE id = %s", (client_id,))
            row = cur.fetchone()
            assert row is not None
            assert row[0] is not None


def test_client_search_and_pagination(client: TestClient, test_user):
    _login(client, test_user)

    # Создаём несколько клиентов
    client.post("/api/clients", json={"name": "Алина Романова", "phone": "89121111111"})
    client.post("/api/clients", json={"name": "Алиса Воронова", "phone": "89122222222"})
    client.post("/api/clients", json={"name": "Белла Ахматова", "phone": "89203333333"})

    # Поиск по имени q (без учёта регистра)
    res_q = client.get("/api/clients?q=али")
    assert res_q.status_code == 200
    data_q = res_q.json()
    assert data_q["total"] == 2
    assert [c["name"] for c in data_q["items"]] == ["Алина Романова", "Алиса Воронова"]

    # Поиск по началу номера (пользователь вводит 912, 8912 или +7912)
    for query_phone in ["912", "8912", "+7912", "+7 (912)"]:
        res_p = client.get(f"/api/clients?phone={query_phone}")
        assert res_p.status_code == 200
        data_p = res_p.json()
        assert data_p["total"] == 2
        assert len(data_p["items"]) == 2

    # Пагинация
    res_page = client.get("/api/clients?limit=2&offset=1")
    assert res_page.status_code == 200
    data_page = res_page.json()
    assert data_page["total"] == 3
    assert len(data_page["items"]) == 2
    assert data_page["items"][0]["name"] == "Алиса Воронова"


def test_duplicate_phone_warning_and_confirm(client: TestClient, test_user):
    _login(client, test_user)

    res1 = client.post(
        "/api/clients",
        json={"name": "Клиент 1", "phone": "89120000000"},
    )
    assert res1.status_code == 201

    # Попытка создать другого клиента с тем же номером (в другом формате) без подтверждения -> 409
    res2 = client.post(
        "/api/clients",
        json={"name": "Клиент 2", "phone": "+7 (912) 000-00-00"},
    )
    assert res2.status_code == 409
    detail = res2.json()["detail"]
    assert detail["code"] == "duplicate_client"
    assert len(detail["matches"]) == 1
    assert detail["matches"][0]["id"] == res1.json()["id"]
    assert detail["matches"][0]["matched_by"] == "phone"

    # С confirm_duplicate=True дубль номера допустим (например, член семьи)
    res2_confirmed = client.post(
        "/api/clients",
        json={
            "name": "Клиент 2",
            "phone": "+7 (912) 000-00-00",
            "confirm_duplicate": True,
        },
    )
    assert res2_confirmed.status_code == 201
    assert res2_confirmed.json()["phone"] == "79120000000"

    # Мягко удаляем обоих клиентов -> теперь тот же номер можно создать без предупреждения
    client.delete(f"/api/clients/{res1.json()['id']}")
    client.delete(f"/api/clients/{res2_confirmed.json()['id']}")

    res3 = client.post(
        "/api/clients",
        json={"name": "Клиент 3", "phone": "89120000000"},
    )
    assert res3.status_code == 201


def test_client_visits_and_earned_aggregates(client: TestClient, test_user):
    _login(client, test_user)

    res = client.post(
        "/api/clients",
        json={"name": "Виктория", "phone": "89998887766"},
    )
    assert res.status_code == 201
    client_id = res.json()["id"]

    # Добавляем записи напрямую в базу
    now = datetime.now(timezone.utc)
    ends = now + timedelta(hours=1)
    with psycopg.connect(sync_test_url, autocommit=True) as conn:
        with conn.cursor() as cur:
            # 1. Завершена, final_price = 2500 (идёт в доход)
            cur.execute(
                """
                INSERT INTO appointments
                (client_id, starts_at, ends_at, status, source, list_price,
                 final_price, price_overridden)
                VALUES (%s, %s, %s, 'completed', 'manual', 2500, 2500, false)
                """,
                (client_id, now, ends),
            )
            # 2. Завершена со скидкой, final_price = 3000 (идёт в доход)
            cur.execute(
                """
                INSERT INTO appointments
                (client_id, starts_at, ends_at, status, source, list_price,
                 final_price, price_overridden)
                VALUES (%s, %s, %s, 'completed', 'manual', 3500, 3000, true)
                """,
                (client_id, now, ends),
            )
            # 3. Запланирована (НЕ должна идти в доход)
            cur.execute(
                """
                INSERT INTO appointments
                (client_id, starts_at, ends_at, status, source, list_price,
                 final_price, price_overridden)
                VALUES (%s, %s, %s, 'scheduled', 'manual', 2000, 2000, false)
                """,
                (client_id, now, ends),
            )
            # 4. Отменена (НЕ должна идти в доход)
            cur.execute(
                """
                INSERT INTO appointments
                (client_id, starts_at, ends_at, status, source, list_price,
                 final_price, price_overridden)
                VALUES (%s, %s, %s, 'cancelled', 'manual', 2000, 2000, false)
                """,
                (client_id, now, ends),
            )
            # 5. Мягко удалена completed (НЕ должна идти в доход)
            cur.execute(
                """
                INSERT INTO appointments
                (client_id, starts_at, ends_at, status, source, list_price,
                 final_price, price_overridden, deleted_at)
                VALUES (%s, %s, %s, 'completed', 'manual', 5000, 5000, false, %s)
                """,
                (client_id, now, ends, now),
            )

    # Проверяем агрегаты в GET /{id} и в общем списке
    client_res = client.get(f"/api/clients/{client_id}")
    assert client_res.status_code == 200
    data = client_res.json()
    assert data["visits_count"] == 2
    assert data["total_earned"] == 5500  # 2500 + 3000

    list_res = client.get("/api/clients")
    assert list_res.status_code == 200
    item = next(c for c in list_res.json()["items"] if c["id"] == client_id)
    assert item["visits_count"] == 2
    assert item["total_earned"] == 5500


def test_client_search_by_name_substring_and_case(client: TestClient, test_user):
    """Поиск по подстроке и разному регистру, с приоритетом префикса."""
    _login(client, test_user)

    client.post("/api/clients", json={"name": "Таня (Татьяна)", "phone": "89001110001"})
    client.post("/api/clients", json={"name": "Аня", "phone": "89001110002"})
    client.post("/api/clients", json={"name": "Ольга", "phone": "89001110003"})

    # Поиск строчными буквами "аня"
    res = client.get("/api/clients?q=аня")
    assert res.status_code == 200
    items = res.json()["items"]
    # Находит "Аня" и "Таня (Татьяна)", при этом "Аня" (начинается на запрос) идёт первой
    names = [c["name"] for c in items]
    assert names == ["Аня", "Таня (Татьяна)"]

    # Поиск заглавными буквами "АНЯ"
    res_upper = client.get("/api/clients?q=АНЯ")
    assert res_upper.status_code == 200
    assert [c["name"] for c in res_upper.json()["items"]] == ["Аня", "Таня (Татьяна)"]


def test_client_search_escapes_special_characters(client: TestClient, test_user):
    """Экранирование спецсимволов % и _ в поисковом запросе."""
    _login(client, test_user)

    client.post("/api/clients", json={"name": "Мария 100%", "phone": "89002220001"})
    client.post("/api/clients", json={"name": "Мария Иванова", "phone": "89002220002"})
    client.post("/api/clients", json={"name": "А_на", "phone": "89002220003"})
    client.post("/api/clients", json={"name": "Анна", "phone": "89002220004"})

    # Поиск со знаком %: не должен срабатывать как wildcard для "Мария Иванова"
    res_percent = client.get("/api/clients?q=100%")
    assert res_percent.status_code == 200
    assert [c["name"] for c in res_percent.json()["items"]] == ["Мария 100%"]

    # Поиск со знаком _: не должен находить "Анна" по паттерну "А_на"
    res_underscore = client.get("/api/clients?q=А_на")
    assert res_underscore.status_code == 200
    assert [c["name"] for c in res_underscore.json()["items"]] == ["А_на"]


def test_client_search_excludes_deleted_client(client: TestClient, test_user):
    """Мягко удалённый клиент не находится в поиске."""
    _login(client, test_user)

    res = client.post("/api/clients", json={"name": "Аня Удаленная", "phone": "89003330001"})
    assert res.status_code == 201
    created_id = res.json()["id"]

    # Удаляем
    del_res = client.delete(f"/api/clients/{created_id}")
    assert del_res.status_code == 200

    # Поиск не должен находить удалённого клиента
    search_res = client.get("/api/clients?q=Удаленная")
    assert search_res.status_code == 200
    assert search_res.json()["total"] == 0
    assert len(search_res.json()["items"]) == 0


def test_create_clients_without_phone_and_duplicate_names(client: TestClient, test_user):
    """Клиентов можно создавать без телефона (None/""/пробелы), в т.ч. нескольких с одним именем."""
    _login(client, test_user)

    r1 = client.post("/api/clients", json={"name": "Анна"})
    # Совпадение по имени без телефона в разном регистре и с пробелами -> предупреждение
    r2_warn = client.post("/api/clients", json={"name": "  анна  ", "phone": None})
    assert r2_warn.status_code == 409
    assert r2_warn.json()["detail"]["code"] == "duplicate_client"
    assert r2_warn.json()["detail"]["matches"][0]["matched_by"] == "name"

    # Нечеткое (подстрока) не должно предупреждать
    r_sub = client.post("/api/clients", json={"name": "Анна Смирнова", "phone": None})
    assert r_sub.status_code == 201

    # Явное подтверждение создаёт второго клиента с таким же именем без телефона
    r2 = client.post(
        "/api/clients",
        json={"name": "Анна", "phone": None, "confirm_duplicate": True},
    )
    r3 = client.post("/api/clients", json={"name": "Мария", "phone": ""})
    r4 = client.post("/api/clients", json={"name": "Ольга", "phone": "   "})

    for res in (r1, r2, r3, r4):
        assert res.status_code == 201, res.text
        assert res.json()["phone"] is None

    # Две Анны без номера — это разные клиенты
    assert r1.json()["id"] != r2.json()["id"]

    # Поиск по имени находит всех Анн без телефона
    search_res = client.get("/api/clients?q=анна")
    assert search_res.status_code == 200
    assert search_res.json()["total"] == 3

    # Поиск по телефону не падает и не возвращает клиентов без номера
    phone_res = client.get("/api/clients?phone=912")
    assert phone_res.status_code == 200
    assert phone_res.json()["total"] == 0


def test_update_client_clear_and_preserve_phone(client: TestClient, test_user):
    """Частичный PATCH без phone сохраняет номер, а пустой/null phone его очищает."""
    _login(client, test_user)

    res = client.post("/api/clients", json={"name": "Ирина", "phone": "+7 912 111-22-33"})
    assert res.status_code == 201
    cid = res.json()["id"]

    # Обновляем только имя — телефон остаётся
    patch_name = client.patch(f"/api/clients/{cid}", json={"name": "Ирина Новая"})
    assert patch_name.status_code == 200
    assert patch_name.json()["phone"] == "79121112233"

    # Очищаем телефон пробелами -> становится None
    patch_clear = client.patch(f"/api/clients/{cid}", json={"phone": "   "})
    assert patch_clear.status_code == 200
    assert patch_clear.json()["phone"] is None

    # Другой клиент может занять этот номер без предупреждения
    res_other = client.post("/api/clients", json={"name": "Света", "phone": "89121112233"})
    assert res_other.status_code == 201

    # И при PATCH у существующего клиента общий номер тоже допустим
    patch_shared = client.patch(f"/api/clients/{cid}", json={"phone": "79121112233"})
    assert patch_shared.status_code == 200
    assert patch_shared.json()["phone"] == "79121112233"


def test_duplicate_client_both_match_and_deleted_ignored(client: TestClient, test_user):
    """Проверка совпадения по обоим полям, игнорирования удалённых и отката без подтверждения."""
    _login(client, test_user)

    deleted_res = client.post("/api/clients", json={"name": "Таня", "phone": "89061112233"})
    assert deleted_res.status_code == 201
    client.delete(f"/api/clients/{deleted_res.json()['id']}")

    # Удалённый клиент не должен мешать
    active_res = client.post("/api/clients", json={"name": "Таня", "phone": "+79061112233"})
    assert active_res.status_code == 201
    active_id = active_res.json()["id"]

    # Совпадение по имени и телефону (разный регистр, пробелы и другой формат номера)
    warn_res = client.post(
        "/api/clients",
        json={"name": "  ТАНЯ ", "phone": "8 (906) 111-22-33"},
    )
    assert warn_res.status_code == 409
    detail = warn_res.json()["detail"]
    assert detail["code"] == "duplicate_client"
    assert len(detail["matches"]) == 1
    assert detail["matches"][0]["id"] == active_id
    assert detail["matches"][0]["matched_by"] == "both"

    # Без подтверждения второй клиент не создан
    list_res = client.get("/api/clients")
    assert list_res.json()["total"] == 1

    # С подтверждением создаётся
    confirm_res = client.post(
        "/api/clients",
        json={
            "name": "Таня",
            "phone": "89061112233",
            "confirm_duplicate": True,
        },
    )
    assert confirm_res.status_code == 201
    assert client.get("/api/clients").json()["total"] == 2


def test_client_without_phone_stats_and_search(client: TestClient, test_user):
    """Статистика по визитам и поиск по имени работают для клиента без номера."""
    _login(client, test_user)

    res = client.post("/api/clients", json={"name": "Карина Безномерова", "phone": None})
    assert res.status_code == 201
    cid = res.json()["id"]

    now = datetime.now(timezone.utc)
    ends = now + timedelta(hours=1)
    with psycopg.connect(sync_test_url, autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO appointments
                (client_id, starts_at, ends_at, status, source, list_price,
                 final_price, price_overridden)
                VALUES (%s, %s, %s, 'completed', 'manual', 2000, 2200, true)
                """,
                (cid, now, ends),
            )

    found = client.get("/api/clients?q=карина")
    assert found.status_code == 200
    items = found.json()["items"]
    assert len(items) == 1
    assert items[0]["id"] == cid
    assert items[0]["phone"] is None
    assert items[0]["visits_count"] == 1
    assert items[0]["total_earned"] == 2200

