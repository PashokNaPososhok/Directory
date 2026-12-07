const el = id => document.getElementById(id);

const labels = {
    id: "ID", code: "Код", name: "Название", reference_code: "Код поставщика",
    title: "Полное название", okpd2Code: "Код ОКПД2", okeiName: "Единица измерения",
    fullname: "Полное название", kladr: "Код региона по КЛАДР", dict_industries_id: "ID отрасли",
    num: "Раздел", search_title: "Название для поиска", section_okpd_id: "ID раздела ОКПД2",
    section_okved_id: "ID раздела ОКВЭД", isCapital: "Столица региона", geo_region_id: "ID региона"
};

const sections = {
    okpd2: { title: "ОКПД2", text: "Коды товаров, работ и услуг.", fields: ["code", "name", "reference_code", "title", "section_okpd_id"], extra: ["search_title"], editable: true },
    okved: { title: "ОКВЭД", text: "Коды видов экономической деятельности.", fields: ["code", "name", "reference_code", "title", "section_okved_id"], extra: ["search_title"], editable: true },
    tnved: { title: "ТН ВЭД", text: "Коды товаров для внешней торговли.", fields: ["code", "name"], editable: true },
    ktru: { title: "КТРУ", text: "Товары, работы и услуги для закупок.", fields: ["code", "name", "okpd2Code", "okeiName"], editable: true },
    sectionsOkpd: { title: "Разделы ОКПД2", text: "Группы продукции по видам деятельности.", fields: ["num", "title"] },
    sectionsOkved: { title: "Разделы ОКВЭД", text: "Группы видов экономической деятельности.", fields: ["num", "title"] },
    countries: { title: "Страны", text: "Список стран.", fields: ["name"] },
    regions: { title: "Регионы", text: "Субъекты России и коды регионов по КЛАДР.", fields: ["name", "fullname", "kladr"] },
    cities: { title: "Города", text: "Города и их регионы.", fields: ["name", "isCapital", "geo_region_id"] },
    industries: { title: "Отрасли", text: "Отрасли поставщиков.", fields: ["title"] },
    activities: { title: "Виды деятельности", text: "Виды деятельности и ID связанных отраслей.", fields: ["title", "dict_industries_id"] },
    stats: { title: "Аналитика API", text: "Запросы с момента запуска сервера." }
};

const api = document.querySelector('meta[name="api-url"]').content.trim().replace(/\/+$/, "");
const form = el("entryForm");
const leaveDialog = el("leaveDialog");
const deleteDialog = el("deleteDialog");
const pages = new Map();

let section = "";
let mode = "list";
let entry = null;
let draft = null;
let activeHash = "#okpd2";
let pendingHash = null;
let deleting = null;
let busy = false;
let notice = "";
let page = 1;
let filters = {};
let search = "";
let waitForSearch;
let loadVersion = 0;
let listRequest;
let statsVersion = 0;

async function request(path, { method = "GET", data, signal } = {}) {
    const options = { method, signal, cache: "no-store" };
    if (data !== undefined) {
        options.headers = { "Content-Type": "application/json" };
        options.body = JSON.stringify(data);
    }
    let body;
    try {
        const response = await fetch(api + path, options);
        body = await response.json();
    } catch (error) {
        if (error.name === "AbortError") throw error;
        throw new Error("Сервис не ответил");
    }
    if (body?.result !== true) {
        const error = new Error(body?.error?.errorName || "Сервис не ответил");
        error.fields = Array.isArray(body?.error?.fields) ? body.error.fields : [];
        throw error;
    }
    return body;
}

function recordPath(collection, id) {
    return "/api/" + collection + (id == null ? "" : "/" + encodeURIComponent(id));
}

function viewPath(id, edit = false) {
    return "#" + section + "/entry/" + encodeURIComponent(id) + (edit ? "/edit" : "");
}

function message(place, text = "", error = false) {
    const node = el(place);
    node.textContent = text;
    node.hidden = !text;
    node.dataset.error = error;
}

function makeFields(place, names, data = {}, editing = false) {
    const fields = el(place);
    fields.replaceChildren();
    for (const name of names) {
        const field = document.createElement("div");
        field.className = "field";
        const label = document.createElement("label");
        const input = document.createElement("input");
        input.id = place + "-" + name;
        input.name = name;
        input.value = data[name] ?? "";
        input.required = editing && (name === "code" || name === "name");
        label.htmlFor = input.id;
        label.textContent = labels[name] + (input.required ? " *" : "");
        field.append(label, input);
        if (editing) {
            const error = document.createElement("span");
            error.id = "fieldError-" + name;
            error.className = "field-error";
            error.hidden = true;
            input.setAttribute("aria-describedby", error.id);
            field.append(error);
        }
        fields.append(field);
    }
}

function displayValue(value) {
    if (typeof value === "boolean") return value ? "Да" : "Нет";
    return value == null || value === "" ? "—" : value;
}

function itemFields(view) {
    return ["id", ...view.fields, ...(view.extra || [])];
}

function listFields(view) {
    return view.editable ? ["code", "name"] : ["id", ...view.fields];
}

function rowButton(text, action, remove = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.className = remove ? "inline remove" : "inline";
    button.onclick = action;
    return button;
}

function showRows(entries) {
    const rows = el("rows");
    const view = sections[section];
    rows.replaceChildren();
    for (const item of entries) {
        const row = rows.insertRow();
        row.dataset.id = item.id;
        for (const name of listFields(view))
            row.insertCell().textContent = displayValue(item[name]);

        const actions = row.insertCell();
        actions.append(rowButton("Открыть", () => navigate(viewPath(item.id))));
        if (view.editable) {
            actions.append(rowButton("Изменить", () => navigate(viewPath(item.id, true))));
            actions.append(rowButton("Удалить", () => confirmDelete(item), true));
        }
    }
}

function listStatus(text, retry = false) {
    el("tableMessage").textContent = text;
    el("tableStatus").hidden = !text && !retry;
    el("retryList").hidden = !retry;
}

function renderPage(reply) {
    showRows(reply.data);
    const { page: number, limit, total } = reply.page;
    const first = reply.data.length ? (number - 1) * limit + 1 : 0;
    const last = first ? first + reply.data.length - 1 : 0;
    el("pageInfo").textContent = "Показано " + first + "–" + last + " из " + total;
    el("previous").disabled = number === 1;
    el("next").disabled = number * limit >= total;
    listStatus(reply.data.length ? "" : "Нет данных");
}

function clearPage() {
    el("rows").replaceChildren();
    el("pageInfo").textContent = "";
    el("previous").disabled = el("next").disabled = true;
}

async function loadList() {
    if (mode !== "list") return;
    listRequest?.abort();
    const controller = new AbortController();
    listRequest = controller;
    const collection = section;
    const limit = Number(el("limit").value);
    const [sort, order] = el("sort").value.split(":");
    const query = new URLSearchParams({ page, limit, q: search, sort, order, ...filters }).toString();
    const cached = pages.get(collection);
    message("listError");

    if (cached?.query === query)
        renderPage(cached.reply);
    else
        clearPage();

    el("previous").disabled = el("next").disabled = true;
    listStatus("Загрузка…");
    try {
        const reply = await request(recordPath(collection) + "?" + query, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!Array.isArray(reply.data) || !reply.page || reply.data.length > limit)
            throw new Error("Сервис вернул неверный формат списка");
        pages.set(collection, { query, reply });
        renderPage(reply);
        setStatus(true);
    } catch (error) {
        if (controller.signal.aborted) return;
        if (error.message !== "Сервис не ответил" || cached?.query !== query)
            clearPage();
        if (error.message === "Сервис не ответил") setStatus(false);
        message("listError", error.message, true);
        listStatus("", true);
    }
}

function setupList() {
    const view = sections[section];
    const fields = listFields(view);
    el("heading").textContent = view.title;
    el("addEntry").hidden = !view.editable;
    makeFields("filterFields", itemFields(view));
    el("columns").replaceChildren();
    el("sort").replaceChildren();
    for (const name of [...fields, "actions"]) {
        const th = document.createElement("th");
        th.scope = "col";
        th.textContent = labels[name] || "Действия";
        el("columns").append(th);
    }
    for (const name of ["id", ...fields.filter(name => name !== "id")]) {
        el("sort").add(new Option(labels[name] + " ↑", name + ":asc"));
        el("sort").add(new Option(labels[name] + " ↓", name + ":desc"));
    }
}

function formValues() {
    return Object.fromEntries(new FormData(form));
}

function isDirty() {
    return draft !== null && JSON.stringify(formValues()) !== draft;
}

function confirmLeave(hash) {
    pendingHash = hash;
    if (!leaveDialog.open) leaveDialog.showModal();
}

function navigate(hash) {
    if (busy || hash === activeHash) return;
    if (isDirty()) {
        confirmLeave(hash);
        return;
    }
    history.pushState(null, "", hash);
    showRoute();
}

function parseRoute() {
    const [collection, view, encoded, action] = location.hash.replace(/^#\/?/, "").split("/");
    const key = Object.hasOwn(sections, collection) ? collection : "okpd2";
    if (key === "stats") return [key, "stats"];
    if (view === "new" && sections[key].editable) return [key, "edit"];
    if (view === "entry" && encoded) {
        try {
            return [key, action === "edit" && sections[key].editable ? "edit" : "details", decodeURIComponent(encoded)];
        } catch { }
    }
    return [key, "list"];
}

function showRoute() {
    activeHash = location.hash || "#okpd2";
    clearTimeout(waitForSearch);
    listRequest?.abort();
    const [collection, nextMode, id] = parseRoute();
    const version = ++loadVersion;
    if (collection !== section) {
        section = collection;
        page = 1;
        search = el("search").value = "";
        filters = {};
        setFiltersOpen(false);
        if (section !== "stats") setupList();
        clearPage();
    }

    for (const link of document.querySelectorAll(".tabs a")) {
        if (link.hash === "#" + section) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
    }
    const additional = el("additional");
    additional.value = [...additional.options].some(o => o.value === section) ? section : "";

    mode = nextMode;
    draft = null;
    entry = null;
    message("notice", notice);
    notice = "";
    el("catalog").hidden = mode !== "list";
    el("analytics").hidden = mode !== "stats";
    el("entryPanel").hidden = mode === "list" || mode === "stats";
    if (mode === "list") loadList();
    else if (mode === "stats") loadStats();
    else if (id === undefined) showForm({});
    else openEntry(id, version);
}

function setFiltersOpen(open) {
    el("filters").hidden = !open;
    el("filterToggle").setAttribute("aria-expanded", open);
    const count = Object.keys(filters).length;
    el("filterToggle").textContent = count ? "Фильтры (" + count + ")" : "Фильтры";
}

function entryLayout(title, editing, loaded) {
    el("entryTitle").textContent = title;
    el("details").hidden = editing || !loaded;
    form.hidden = !editing;
    el("editDetails").hidden = editing || !loaded || !sections[section].editable;
    el("saveEntry").hidden = !editing;
    message("entryMessage");
}

async function openEntry(id, version) {
    entryLayout("Запись № " + id, false, false);
    message("entryMessage", "Загрузка…");
    try {
        const reply = await request(recordPath(section, id));
        if (version !== loadVersion) return;
        entry = reply.data;
        if (mode === "edit") {
            showForm(entry);
            return;
        }
        const details = el("details");
        details.replaceChildren();
        for (const name of itemFields(sections[section])) {
            const term = document.createElement("dt");
            const value = document.createElement("dd");
            term.textContent = labels[name];
            value.textContent = displayValue(entry[name]);
            details.append(term, value);
        }
        entryLayout("Запись № " + id, false, true);
    } catch (error) {
        if (version === loadVersion)
            message("entryMessage", error.message, true);
    }
}

function showForm(values) {
    const view = sections[section];
    makeFields("entryFields", [...view.fields, ...(view.extra || [])], values, true);
    entryLayout(entry ? "Изменить запись № " + entry.id : "Добавить запись", true, true);
    draft = JSON.stringify(formValues());
    form.elements.code.focus();
}

function setFieldError(name, text) {
    const input = form.elements.namedItem(name);
    const field = el("fieldError-" + name);
    if (!input || !field) return false;
    message(field.id, text, true);
    if (text) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
    return true;
}

function confirmDelete(item) {
    deleting = item;
    el("deleteNote").textContent = item.code + " — " + item.name;
    message("deleteMessage");
    deleteDialog.showModal();
}

async function deleteEntry() {
    if (busy || !deleting) return;
    busy = el("deleteEntry").disabled = true;
    try {
        await request(recordPath(section, deleting.id), { method: "DELETE" });
        deleteDialog.close();
        pages.delete(section);
        message("notice", "Запись удалена");
        await loadList();
        if (page > 1 && el("rows").rows.length === 0 && el("listError").hidden) {
            page--;
            await loadList();
        }
    } catch (error) {
        message("deleteMessage", error.message, true);
    } finally {
        busy = el("deleteEntry").disabled = false;
    }
}

async function saveEntry(event) {
    event.preventDefault();
    if (busy) return;
    busy = el("saveEntry").disabled = true;
    message("entryMessage");
    const data = formValues();
    for (const name of Object.keys(data)) {
        setFieldError(name, "");
        data[name] = data[name].trim();
        if (!data[name] && name !== "code" && name !== "name")
            data[name] = null;
    }
    const updating = entry !== null;
    try {
        await request(recordPath(section, entry?.id), { method: updating ? "PUT" : "POST", data });
        draft = null;
        pages.delete(section);
        notice = updating ? "Изменения сохранены" : "Запись добавлена";
        if (!updating) {
            page = 1;
            search = el("search").value = "";
            filters = {};
            el("filters").reset();
            el("sort").value = "id:asc";
            setFiltersOpen(false);
        }
        busy = false;
        navigate("#" + section);
    } catch (error) {
        const fields = (error.fields || []).filter(name =>
            setFieldError(name, error.message + ": " + labels[name]));
        if (fields.length) form.elements.namedItem(fields[0]).focus();
        else message("entryMessage", error.message, true);
    } finally {
        busy = el("saveEntry").disabled = false;
    }
}

function setStatus(online) {
    el("apiText").textContent = online ? "API доступен" : "API недоступен";
    el("apiText").dataset.state = online ? "online" : "offline";
}

async function loadStats() {
    const version = ++statsVersion;
    try {
        const { data: stats } = await request("/api/stats");
        if (version !== statsVersion) return;
        if (mode !== "list" || !el("listError").textContent.includes("Сервис не ответил"))
            setStatus(true);
        el("summary").textContent = "Запросов: " + stats.requests +
            "  ·  Успехов: " + stats.success + "  ·  Ошибок: " + stats.errors;
        el("statsRows").replaceChildren();
        for (const [name, counter] of Object.entries(stats.byCollection || {})) {
            const row = el("statsRows").insertRow();
            for (const value of [sections[name]?.title || name, counter.requests, counter.success, counter.errors])
                row.insertCell().textContent = value;
        }

        el("errorBanner").hidden = !stats.lastError;
        if (stats.lastError) {
            const error = stats.lastError;
            const time = new Intl.DateTimeFormat("ru-RU", {
                timeZone: "Europe/Samara", day: "2-digit", month: "2-digit", year: "numeric",
                hour: "2-digit", minute: "2-digit", hourCycle: "h23"
            }).format(new Date(error.time));
            el("errorText").textContent = "Последняя ошибка API — " + error.text;
            el("errorMeta").textContent = time + " (Ижевск), запрос " + error.requestId;
        }
    } catch (error) {
        if (version !== statsVersion) return;
        if (mode === "stats") {
            message("notice", error.message, true);
            el("summary").textContent = "";
            el("statsRows").replaceChildren();
        }
    }
}

function firstPage() {
    page = 1;
    loadList();
}
function applySearch() {
    clearTimeout(waitForSearch);
    search = el("search").value.trim();
    firstPage();
}

document.querySelector(".tabs").onclick = event => {
    const link = event.target.closest("a");
    if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        navigate(link.hash);
    }
};
el("additional").onchange = event => {
    const target = event.target.value;
    event.target.value = [...event.target.options].some(o => o.value === section) ? section : "";
    if (target) navigate("#" + target);
};
window.addEventListener("hashchange", () => {
    const target = location.hash || "#okpd2";
    if (isDirty() || busy) {
        history.replaceState(null, "", activeHash);
        if (!busy) confirmLeave(target);
    } else if (target !== activeHash) showRoute();
});
window.addEventListener("beforeunload", event => {
    if (isDirty()) {
        event.preventDefault();
        event.returnValue = "";
    }
});
el("stay").onclick = () => leaveDialog.close();
el("leave").onclick = () => {
    draft = null;
    leaveDialog.close();
    navigate(pendingHash);
};
el("searchForm").onsubmit = event => { event.preventDefault(); applySearch(); };
el("search").oninput = () => {
    clearTimeout(waitForSearch);
    waitForSearch = setTimeout(applySearch, 260);
};
el("filterToggle").onclick = () => setFiltersOpen(el("filters").hidden);
el("filters").onsubmit = event => {
    event.preventDefault();
    filters = Object.fromEntries([...new FormData(el("filters"))].filter(([, value]) => value));
    setFiltersOpen(false);
    firstPage();
};
el("clearFilters").onclick = () => {
    el("filters").reset();
    filters = {};
    setFiltersOpen(false);
    firstPage();
};
el("sort").onchange = el("limit").onchange = firstPage;
el("previous").onclick = () => { page--; loadList(); };
el("next").onclick = () => { page++; loadList(); };
el("retryList").onclick = loadList;
el("refreshStats").onclick = loadStats;
el("addEntry").onclick = () => navigate("#" + section + "/new");
el("editDetails").onclick = () => navigate(viewPath(entry.id, true));
el("backToList").onclick = () => navigate("#" + section);
el("cancelDelete").onclick = () => { if (!busy) deleteDialog.close(); };
el("deleteEntry").onclick = deleteEntry;
deleteDialog.oncancel = event => { if (busy) event.preventDefault(); };
deleteDialog.onclose = () => { deleting = null; };
form.onsubmit = saveEntry;
form.oninput = event => setFieldError(event.target.name, "");
showRoute();
if (mode !== "stats") loadStats();
