// Open-Meteo endpoints for city geocoding and weather forecast data
const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";

// LocalStorage keys and 30-minute cache TTL in milliseconds
const CACHE_PREFIX = "weather_cache_v1:";
const RECENT_CITIES_KEY = "weather_recent_cities_v1";
const UNIT_PREF_KEY = "weather_unit_pref_v1";
const CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_RECENT_CITIES = 5;

// Active state held in memory for instant unit conversion without network calls
let activePayload = null;
let activeStaleMode = false;
let currentUnit = loadSavedUnit();
let candidateCities = [];

// DOM element references
const searchForm = document.getElementById("search-form");
const cityInput = document.getElementById("city-input");
const searchBtn = document.getElementById("search-btn");
const unitToggleBtn = document.getElementById("unit-toggle-btn");
const recentCitiesEl = document.getElementById("recent-cities");
const statusMessageEl = document.getElementById("status-message");
const citySelectionEl = document.getElementById("city-selection");
const currentWeatherEl = document.getElementById("current-weather");
const forecastSectionEl = document.getElementById("forecast-section");
const forecastListEl = document.getElementById("forecast-list");

// Load persisted temperature unit ("C" or "F") from localStorage
function loadSavedUnit() {
  try {
    const saved = localStorage.getItem(UNIT_PREF_KEY);
    return saved === "F" ? "F" : "C";
  } catch {
    return "C";
  }
}

// Save temperature unit preference to localStorage
function saveUnitPreference(unit) {
  try {
    localStorage.setItem(UNIT_PREF_KEY, unit);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

// Convert Celsius temperature to the currently selected unit
function formatTemperature(celsiusValue) {
  const num = Number(celsiusValue);
  if (Number.isNaN(num)) {
    return "-";
  }
  if (currentUnit === "F") {
    const fahrenheit = Math.round((num * 9) / 5 + 32);
    return `${fahrenheit}°F`;
  }
  return `${Math.round(num)}°C`;
}

// Create an isolated LTR span so temperature and unit never flip in RTL text
function createTemperatureSpan(celsiusValue) {
  const span = document.createElement("span");
  span.className = "temp-value";
  span.setAttribute("dir", "ltr");
  span.textContent = formatTemperature(celsiusValue);
  return span;
}

// Build a label element followed by an isolated LTR temperature span
function createLabeledTemperature(labelText, celsiusValue) {
  const wrapper = document.createElement("span");
  wrapper.textContent = `${labelText}: `;
  wrapper.appendChild(createTemperatureSpan(celsiusValue));
  return wrapper;
}

// Update the unit toggle button label to reflect the active unit
function updateUnitButtonLabel() {
  unitToggleBtn.textContent = currentUnit === "C" ? "واحد دما: °C (تغییر به °F)" : "واحد دما: °F (تغییر به °C)";
}

// Map WMO weather codes strictly according to Table 1 in the project specification
function getWeatherInfo(code) {
  const numericCode = Number(code);
  if (numericCode === 0) {
    return { label: "صاف", icon: "☀️" };
  }
  if (numericCode === 1 || numericCode === 2) {
    return { label: "کمی ابری", icon: "🌤️" };
  }
  if (numericCode === 3) {
    return { label: "ابری", icon: "☁️" };
  }
  if (numericCode === 45 || numericCode === 48) {
    return { label: "مه", icon: "🌫️" };
  }
  if ([51, 53, 55, 56, 57].includes(numericCode)) {
    return { label: "نم نم باران", icon: "🌦️" };
  }
  if ([61, 63, 65, 66, 67].includes(numericCode)) {
    return { label: "باران", icon: "🌧️" };
  }
  if ([71, 73, 75, 77].includes(numericCode)) {
    return { label: "برف", icon: "❄️" };
  }
  if ([80, 81, 82].includes(numericCode)) {
    return { label: "رگبار باران", icon: "⛈️" };
  }
  if (numericCode === 85 || numericCode === 86) {
    return { label: "رگبار برف", icon: "🌨️" };
  }
  if ([95, 96, 99].includes(numericCode)) {
    return { label: "رعد و برق", icon: "⚡" };
  }
  return { label: "نامشخص", icon: "🌡️" };
}

// Render status or error text inside the dedicated page banner
function showStatus(message, isError = false) {
  statusMessageEl.textContent = message;
  statusMessageEl.classList.toggle("is-error", isError);
  statusMessageEl.hidden = false;
}

// Clear and hide the status banner
function hideStatus() {
  statusMessageEl.textContent = "";
  statusMessageEl.classList.remove("is-error");
  statusMessageEl.hidden = true;
}

// Clear and hide candidate city selection buttons
function clearCitySelection() {
  citySelectionEl.replaceChildren();
  citySelectionEl.hidden = true;
  candidateCities = [];
}

// Hide current weather and seven-day forecast containers
function hideWeatherSections() {
  activePayload = null;
  activeStaleMode = false;

  currentWeatherEl.hidden = true;
  currentWeatherEl.replaceChildren();
  currentWeatherEl.classList.remove("day-theme", "night-theme");

  forecastSectionEl.hidden = true;
  forecastListEl.replaceChildren();
}

// Format ISO date into "امروز" for day 0 and Persian weekday name for subsequent days
function formatDayLabel(isoDate, index) {
  if (index === 0) {
    return "امروز";
  }
  const dateObj = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(dateObj.getTime())) {
    return isoDate;
  }
  return dateObj.toLocaleDateString("fa-IR", { weekday: "long" });
}

// Build a coordinate-based cache key so multilingual names for the same city share cache
function getCoordinateCacheKey(city) {
  const lat = Number(city.latitude).toFixed(4);
  const lon = Number(city.longitude).toFixed(4);
  return `${CACHE_PREFIX}${lat},${lon}`;
}

// Read cached weather record from localStorage by city coordinates
function readCachedWeather(city) {
  try {
    const raw = localStorage.getItem(getCoordinateCacheKey(city));
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.weather || typeof parsed.savedAt !== "number") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// Write weather response and timestamp into localStorage keyed by coordinates
function writeCachedWeather(city, weatherData) {
  const record = {
    city,
    weather: weatherData,
    savedAt: Date.now()
  };
  try {
    localStorage.setItem(getCoordinateCacheKey(city), JSON.stringify(record));
  } catch {
    // Ignore storage quota errors
  }
  return record;
}

// Load the list of up to five recently viewed cities from localStorage
function loadRecentCities() {
  try {
    const raw = localStorage.getItem(RECENT_CITIES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// Persist a newly viewed city at the front of the 5-item recent history list
function recordRecentCity(city) {
  const existing = loadRecentCities();
  const coordKey = getCoordinateCacheKey(city);
  const filtered = existing.filter((item) => getCoordinateCacheKey(item) !== coordKey);

  const compactCity = {
    id: city.id,
    name: city.name,
    admin1: city.admin1 || "",
    country: city.country || "",
    latitude: city.latitude,
    longitude: city.longitude
  };

  const updated = [compactCity, ...filtered].slice(0, MAX_RECENT_CITIES);
  try {
    localStorage.setItem(RECENT_CITIES_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage errors
  }
  renderRecentCities();
}

// Render the five recent city buttons beneath the search form
function renderRecentCities() {
  const recents = loadRecentCities();
  recentCitiesEl.replaceChildren();

  if (recents.length === 0) {
    recentCitiesEl.hidden = true;
    return;
  }

  const label = document.createElement("span");
  label.className = "recent-label";
  label.textContent = "شهرهای اخیر:";
  recentCitiesEl.appendChild(label);

  recents.forEach((city) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "recent-city-btn";
    btn.textContent = formatCityTitle(city);
    btn.addEventListener("click", () => {
      clearCitySelection();
      fetchWeatherForCity(city);
    });
    recentCitiesEl.appendChild(btn);
  });

  recentCitiesEl.hidden = false;
}

// Format city title including province (admin1) and country
function formatCityTitle(city) {
  const parts = [city.name];
  if (city.admin1 && city.admin1 !== city.name) {
    parts.push(city.admin1);
  }
  if (city.country) {
    parts.push(city.country);
  }
  return parts.join("، ");
}

// Render buttons when geocoding returns multiple matching cities
function renderCitySelection(cities) {
  candidateCities = cities;
  citySelectionEl.replaceChildren();

  const guideText = document.createElement("p");
  guideText.textContent = "چند شهر با این نام پیدا شد؛ شهر مورد نظر را انتخاب کنید:";
  citySelectionEl.appendChild(guideText);

  cities.forEach((city, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "city-option-btn";
    btn.textContent = formatCityTitle(city);
    btn.addEventListener("click", () => {
      fetchWeatherForCity(candidateCities[idx]);
    });
    citySelectionEl.appendChild(btn);
  });

  citySelectionEl.hidden = false;
}

// Render current weather card with apparent temperature and day/night CSS classes
function renderCurrentWeather(city, currentData, isStale) {
  const weatherInfo = getWeatherInfo(currentData.weather_code);
  const isDay = Number(currentData.is_day) === 1;

  currentWeatherEl.replaceChildren();
  currentWeatherEl.classList.remove("day-theme", "night-theme");
  currentWeatherEl.classList.add(isDay ? "day-theme" : "night-theme");

  const headerDiv = document.createElement("div");
  headerDiv.className = "current-weather-header";

  const cityHeading = document.createElement("h2");
  cityHeading.textContent = `${city.name}${city.country ? `، ${city.country}` : ""}`;

  const badgesDiv = document.createElement("div");
  badgesDiv.className = "current-badges";

  if (isStale) {
    const staleBadge = document.createElement("span");
    staleBadge.className = "stale-badge";
    staleBadge.textContent = "داده ی قدیمی";
    badgesDiv.appendChild(staleBadge);
  }

  const periodBadge = document.createElement("span");
  periodBadge.textContent = isDay ? "روز" : "شب";
  badgesDiv.appendChild(periodBadge);

  headerDiv.appendChild(cityHeading);
  headerDiv.appendChild(badgesDiv);

  const tempBox = document.createElement("div");
  tempBox.className = "current-temp-box";

  const iconSpan = document.createElement("span");
  iconSpan.textContent = weatherInfo.icon;

  const tempSpan = createTemperatureSpan(currentData.temperature_2m);

  const descSpan = document.createElement("span");
  descSpan.textContent = weatherInfo.label;

  tempBox.appendChild(iconSpan);
  tempBox.appendChild(tempSpan);
  tempBox.appendChild(descSpan);

  const detailsDiv = document.createElement("div");
  detailsDiv.className = "current-details";

  const apparentSpan = createLabeledTemperature("دمای احساسی", currentData.apparent_temperature);

  const humiditySpan = document.createElement("span");
  humiditySpan.textContent = `رطوبت: ${currentData.relative_humidity_2m}%`;

  const windSpan = document.createElement("span");
  windSpan.textContent = `سرعت باد: ${currentData.wind_speed_10m} km/h`;

  detailsDiv.appendChild(apparentSpan);
  detailsDiv.appendChild(humiditySpan);
  detailsDiv.appendChild(windSpan);

  currentWeatherEl.appendChild(headerDiv);
  currentWeatherEl.appendChild(tempBox);
  currentWeatherEl.appendChild(detailsDiv);
  currentWeatherEl.hidden = false;
}

// Render seven-day forecast cards using the currently selected temperature unit
function renderForecast(dailyData) {
  forecastListEl.replaceChildren();

  const times = dailyData.time || [];
  const codes = dailyData.weather_code || [];
  const maxTemps = dailyData.temperature_2m_max || [];
  const minTemps = dailyData.temperature_2m_min || [];
  const rainProbs = dailyData.precipitation_probability_max || [];

  const daysCount = Math.min(7, times.length);
  for (let i = 0; i < daysCount; i += 1) {
    const info = getWeatherInfo(codes[i]);

    const card = document.createElement("article");
    card.className = "forecast-card";

    const dayEl = document.createElement("div");
    dayEl.className = "forecast-day";
    dayEl.textContent = formatDayLabel(times[i], i);

    const iconEl = document.createElement("div");
    iconEl.className = "forecast-icon";
    iconEl.textContent = info.icon;

    const tempsEl = document.createElement("div");
    tempsEl.className = "forecast-temps";

    const maxEl = createLabeledTemperature("بیشینه", maxTemps[i]);
    const minEl = createLabeledTemperature("کمینه", minTemps[i]);

    tempsEl.appendChild(maxEl);
    tempsEl.appendChild(minEl);

    const rainEl = document.createElement("div");
    rainEl.className = "forecast-rain";
    const rainValue = rainProbs[i] ?? 0;
    rainEl.textContent = `احتمال بارش: ${rainValue}%`;

    card.appendChild(dayEl);
    card.appendChild(iconEl);
    card.appendChild(tempsEl);
    card.appendChild(rainEl);

    forecastListEl.appendChild(card);
  }

  forecastSectionEl.hidden = daysCount === 0;
}

// Display weather record and update active state for unit toggling
function displayWeatherRecord(record, cacheAgeMinutes = null, isStale = false) {
  activePayload = record;
  activeStaleMode = isStale;

  clearCitySelection();
  renderCurrentWeather(record.city, record.weather.current, isStale);
  renderForecast(record.weather.daily);
  recordRecentCity(record.city);

  if (isStale) {
    showStatus("خطا در اتصال به سرویس هواشناسی؛ نمایش آخرین داده ذخیره‌شده با برچسب «داده ی قدیمی».", true);
  } else if (cacheAgeMinutes !== null) {
    const minutesLabel = cacheAgeMinutes === 0 ? "کمتر از ۱ دقیقه پیش" : `${cacheAgeMinutes} دقیقه پیش`;
    showStatus(`این داده از حافظه موقت خوانده شد و ${minutesLabel} دریافت شده است.`, false);
  } else {
    hideStatus();
  }
}

// Fetch weather from Open-Meteo or serve fresh (<30 min) localStorage cache
async function fetchWeatherForCity(city) {
  const cachedRecord = readCachedWeather(city);
  if (cachedRecord) {
    const ageMs = Date.now() - cachedRecord.savedAt;
    if (ageMs < CACHE_TTL_MS) {
      const ageMinutes = Math.floor(ageMs / 60000);
      displayWeatherRecord({ ...cachedRecord, city }, ageMinutes, false);
      return;
    }
  }

  searchBtn.disabled = true;
  showStatus(`در حال دریافت وضعیت هوا برای «${formatCityTitle(city)}»...`, false);

  try {
    const params = new URLSearchParams({
      latitude: String(city.latitude),
      longitude: String(city.longitude),
      current: "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
      timezone: "auto",
      forecast_days: "7"
    });

    const response = await fetch(`${FORECAST_URL}?${params.toString()}`);
    if (!response.ok) {
      throw new Error(`خطای شبکه با کد وضعیت ${response.status}`);
    }

    const data = await response.json();
    if (!data.current || !data.daily) {
      throw new Error("ساختار اطلاعات دریافتی از سرویس هواشناسی ناقص است.");
    }

    const savedRecord = writeCachedWeather(city, data);
    displayWeatherRecord(savedRecord, null, false);
  } catch (error) {
    if (cachedRecord) {
      displayWeatherRecord({ ...cachedRecord, city }, null, true);
    } else {
      hideWeatherSections();
      showStatus(`امکان دریافت اطلاعات هوا وجود ندارد: ${error.message}`, true);
    }
  } finally {
    searchBtn.disabled = false;
  }
}

// Query Open-Meteo geocoding API for matching cities
async function searchCity(queryText) {
  searchBtn.disabled = true;
  clearCitySelection();
  hideWeatherSections();
  showStatus(`در حال جستجوی شهر «${queryText}»...`, false);

  try {
    const params = new URLSearchParams({
      name: queryText,
      count: "5",
      language: "fa",
      format: "json"
    });

    const response = await fetch(`${GEOCODING_URL}?${params.toString()}`);
    if (!response.ok) {
      throw new Error(`خطای ارتباط با سرویس جستجوی شهر (کد ${response.status})`);
    }

    const data = await response.json();
    const results = Array.isArray(data.results) ? data.results : [];

    if (results.length === 0) {
      showStatus("شهری با این نام پیدا نشد.", true);
      return;
    }

    if (results.length === 1) {
      await fetchWeatherForCity(results[0]);
      return;
    }

    hideStatus();
    renderCitySelection(results);
  } catch (error) {
    showStatus(`خطا در جستجوی شهر: ${error.message}`, true);
  } finally {
    searchBtn.disabled = false;
  }
}

// Handle search form submission and validate non-empty input without alert()
searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const trimmedQuery = cityInput.value.trim();

  if (!trimmedQuery) {
    clearCitySelection();
    hideWeatherSections();
    showStatus("لطفاً نام یک شهر را وارد کنید.", true);
    cityInput.focus();
    return;
  }

  searchCity(trimmedQuery);
});

// Toggle between Celsius and Fahrenheit locally and re-render visible weather
unitToggleBtn.addEventListener("click", () => {
  currentUnit = currentUnit === "C" ? "F" : "C";
  saveUnitPreference(currentUnit);
  updateUnitButtonLabel();

  if (activePayload) {
    renderCurrentWeather(activePayload.city, activePayload.weather.current, activeStaleMode);
    renderForecast(activePayload.weather.daily);
  }
});

// Initialize unit button label and recent city buttons on page load
updateUnitButtonLabel();
renderRecentCities();
