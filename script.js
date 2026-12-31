const $ = id => document.getElementById(id);
const STORAGE = "weather-pr-v1";
const forecastURL = "https://api.open-meteo.com/v1/forecast";
const searchURL = "https://geocoding-api.open-meteo.com/v1/search";
let state = { places: [], active: null };
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE));
  if (saved && Array.isArray(saved.places)) state = saved;
} catch {}
const weather = new Map();
let selected = null, searchTimer, searchController, geoPending = false;
if (!state.places.some(p => p.id === state.active)) state.active = state.places[0]?.id ?? null;

function save() {
  try { localStorage.setItem(STORAGE, JSON.stringify(state)); }
  catch { message("geo-status", "Не удалось сохранить города в браузере.", true); }
}
function message(id, text, error = false) {
  $(id).textContent = text;
  $(id).classList.toggle("error", error);
}
function element(tag, text = "", cls = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
async function request(url, params, signal) {
  const response = await fetch(url + "?" + new URLSearchParams(params), {
    cache: "no-store", signal
  });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.json();
}
function weatherCode(code) {
  if (code === 0) return ["☀️", "Ясно"];
  if (code === 1 || code === 2) return ["🌤️", "Переменная облачность"];
  if (code === 3) return ["☁️", "Пасмурно"];
  if ([45, 48].includes(code)) return ["🌫️", "Туман"];
  if ([51, 53, 55, 56, 57].includes(code)) return ["🌦️", "Морось"];
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return ["🌧️", "Дождь"];
  if ([71, 73, 75, 77, 85, 86].includes(code)) return ["🌨️", "Снег"];
  if ([95, 96, 99].includes(code)) return ["⛈️", "Гроза"];
  return ["•", "Нет данных"];
}
function temperature(value) {
  if (!Number.isFinite(value)) return "нет данных";
  const n = Math.round(value);
  return (n > 0 ? "+" : "") + n + "°";
}
function metric(value, unit) {
  return Number.isFinite(value) ? Math.round(value) + unit : "нет данных";
}
function renderCities() {
  $("cities").replaceChildren();
  for (const p of state.places) {
    const button = element("button", p.name, "city-tab");
    button.type = "button";
    button.classList.toggle("active", p.id === state.active);
    button.setAttribute("aria-pressed", p.id === state.active);
    if (p.detail) button.title = p.detail;
    button.addEventListener("click", () => {
      state.active = p.id;
      save();
      render();
    });
    $("cities").append(button);
  }
  $("refresh").disabled = !state.places.length ||
    state.places.some(p => weather.get(p.id)?.status === "loading");
  $("geo").disabled = geoPending;
}
function render() {
  renderCities();
  const panel = $("weather");
  panel.replaceChildren();
  const place = state.places.find(p => p.id === state.active);
  if (!place) {
    panel.append(element("p", "Разрешите определить местоположение или добавьте город.", "hint"));
    return;
  }
  const title = element("div", "", "place-title");
  const heading = element("div");
  heading.append(element("h2", place.name), element("p", place.detail || "По координатам устройства", "hint"));
  const remove = element("button", "Удалить", "button secondary");
  remove.type = "button";
  remove.addEventListener("click", () => {
    state.places = state.places.filter(p => p.id !== place.id);
    weather.delete(place.id);
    state.active = state.places[0]?.id ?? null;
    save();
    render();
  });
  title.append(heading, remove);
  panel.append(title);
  const entry = weather.get(place.id);
  if (!entry || entry.status === "loading") {
    panel.append(element("p", "Загружаем прогноз…", "hint"));
    return;
  }
  if (entry.status === "error") {
    panel.append(element("p", "Не удалось получить прогноз. Проверьте интернет и нажмите «Обновить».", "error"));
    return;
  }
  const { current, daily } = entry.data;
  const [icon, description] = weatherCode(current.weather_code);
  const currentBox = element("div", "", "current");
  const row = element("div", "", "current-main");
  const info = element("div");
  info.append(element("p", "Сейчас", "hint"), element("p", description));
  row.append(element("span", icon, "weather-icon"),
    element("span", temperature(current.temperature_2m), "big-temp"), info);
  const metrics = element("div", "", "metrics");
  metrics.append(element("span", "Ощущается: " + temperature(current.apparent_temperature)),
    element("span", "Влажность: " + metric(current.relative_humidity_2m, "%")),
    element("span", "Ветер: " + metric(current.wind_speed_10m, " км/ч")));
  currentBox.append(row, metrics);
  panel.append(currentBox, element("h2", "Прогноз на 3 дня"));
  const days = element("div", "", "days");
  daily.time.slice(0, 3).forEach((date, i) => {
    const day = element("article", "", "day");
    const [dayIcon, dayText] = weatherCode(daily.weather_code[i]);
    const dateText = new Date(date + "T12:00:00").toLocaleDateString("ru-RU", {
      day: "numeric", month: "long"
    });
    const temps = element("p", temperature(daily.temperature_2m_max[i]) + " / ", "temperatures");
    temps.append(element("span", temperature(daily.temperature_2m_min[i])));
    day.append(element("h3", ["Сегодня", "Завтра", "Послезавтра"][i]),
      element("p", dateText, "hint"), element("span", dayIcon, "weather-icon"),
      element("p", dayText), temps,
      element("p", "Осадки: " + metric(daily.precipitation_probability_max[i], "%"), "hint"));
    days.append(day);
  });
  panel.append(days, element("p", "Обновлено: " + entry.updated + " (время устройства)", "hint"));
}
async function loadWeather(place) {
  const pending = { status: "loading" };
  weather.set(place.id, pending);
  render();
  let result;
  try {
    const data = await request(forecastURL, {
      latitude: place.latitude, longitude: place.longitude,
      current: "temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
      forecast_days: 3, timezone: "auto"
    }, AbortSignal.timeout(15000));
    if (!data.current || data.daily?.time?.length < 3 || !data.daily?.time)
      throw new Error("Неполный прогноз");
    result = { status: "success", data, updated: new Date().toLocaleTimeString("ru-RU") };
  } catch {
    result = { status: "error" };
  }
  // Не перезаписываем данные, если город удалили или запрос уже заменён.
  if (weather.get(place.id) === pending) {
    weather.set(place.id, result);
    render();
  }
}
function refreshAll() {
  return Promise.all(state.places.map(loadWeather));
}
function addPlace(place) {
  const existing = state.places.findIndex(p => p.id === place.id);
  if (existing < 0) state.places.push(place);
  else state.places[existing] = place;
  state.active = place.id;
  save();
  loadWeather(place);
}
function locate() {
  if (geoPending) return;
  if (!navigator.geolocation) {
    message("geo-status", "Геолокация недоступна. Введите город вручную.", true);
    return;
  }
  geoPending = true;
  renderCities();
  message("geo-status", "Определяем местоположение…");
  navigator.geolocation.getCurrentPosition(position => {
    geoPending = false;
    message("geo-status", "Местоположение получено.");
    addPlace({ id: "geo", name: "Текущее местоположение",
      latitude: position.coords.latitude, longitude: position.coords.longitude });
  }, () => {
    geoPending = false;
    renderCities();
    message("geo-status", "Нет доступа к геолокации. Добавьте город вручную.", true);
    $("city-input").focus();
  }, { timeout: 10000, maximumAge: 0 });
}
function closeSuggestions() {
  $("suggestions").hidden = true;
  $("suggestions").replaceChildren();
}
$("city-input").addEventListener("input", () => {
  selected = null;
  clearTimeout(searchTimer);
  searchController?.abort();
  closeSuggestions();
  const query = $("city-input").value.trim();
  message("search-message", query.length < 2 ? "Введите минимум 2 символа." : "Ищем города…");
  if (query.length < 2) return;
  searchTimer = setTimeout(async () => {
    const controller = new AbortController();
    searchController = controller;
    try {
      const data = await request(searchURL, { name: query, count: 15, language: "ru", format: "json" },
        AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]));
      if (controller.signal.aborted || $("city-input").value.trim() !== query) return;
      const results = (data.results || []).filter(p => /^PPL/.test(p.feature_code || ""));
      if (!results.length) {
        message("search-message", "Город не найден.", true);
        return;
      }
      for (const p of results) {
        const detail = [...new Set([p.admin1, p.country].filter(Boolean))].join(", ");
        const place = { id: String(p.id), name: p.name, detail,
          latitude: p.latitude, longitude: p.longitude };
        const item = element("li");
        const button = element("button", p.name + (detail ? " · " + detail : ""), "option");
        button.type = "button";
        button.addEventListener("click", () => {
          selected = place;
          $("city-input").value = place.name;
          closeSuggestions();
          message("search-message", "Выбран город: " + place.name);
        });
        item.append(button);
        $("suggestions").append(item);
      }
      $("suggestions").hidden = false;
      message("search-message", "Выберите город из списка.");
    } catch {
      if (!controller.signal.aborted) message("search-message", "Ошибка поиска. Проверьте интернет.", true);
    }
  }, 350);
});
$("city-form").addEventListener("submit", e => {
  e.preventDefault();
  if (!selected) {
    message("search-message", "Выберите существующий город из выпадающего списка.", true);
    return;
  }
  if (state.places.some(p => p.id === selected.id)) {
    message("search-message", "Этот город уже добавлен.", true);
    return;
  }
  const place = selected;
  selected = null;
  $("city-input").value = "";
  closeSuggestions();
  message("search-message", "Город добавлен.");
  addPlace(place);
});
$("refresh").addEventListener("click", refreshAll);
$("geo").addEventListener("click", locate);
render();
if (state.places.length) refreshAll();
else locate();
