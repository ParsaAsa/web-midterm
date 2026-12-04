// Open-Meteo endpoints for city geocoding and weather forecast data
const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";

// Session-scoped cache keyed by unique city identifier
const weatherCache = new Map();

// Last list of candidate cities returned by geocoding
let candidateCities = [];

// DOM element references
const searchForm = document.getElementById("search-form");
const cityInput = document.getElementById("city-input");
const searchBtn = document.getElementById("search-btn");
const statusMessageEl = document.getElementById("status-message");
const citySelectionEl = document.getElementById("city-selection");
const currentWeatherEl = document.getElementById("current-weather");
const forecastSectionEl = document.getElementById("forecast-section");
const forecastListEl = document.getElementById("forecast-list");

// Map WMO weather codes to Persian labels and visual icons
const WEATHER_CODE_MAP = {
  0: { label: "آسمان صاف", icon: "☀️" },
  1: { label: "عمدتاً صاف", icon: "🌤️" },
  2: { label: "نیمه‌ابری", icon: "⛅" },
  3: { label: "ابری", icon: "☁️" },
  45: { label: "مه‌آلود", icon: "🌫️" },
  48: { label: "مه یخ‌زده", icon: "🌫️" },
  51: { label: "نم‌نم باران خفیف", icon: "🌦️" },
  53: { label: "نم‌نم باران متوسط", icon: "🌦️" },
  55: { label: "نم‌نم باران شدید", icon: "🌧️" },
  61: { label: "باران خفیف", icon: "🌧️" },
  63: { label: "باران متوسط", icon: "🌧️" },
  65: { label: "باران شدید", icon: "⛈️" },
  71: { label: "بارش برف خفیف", icon: "🌨️" },
  73: { label: "بارش برف متوسط", icon: "🌨️" },
  75: { label: "بارش برف سنگین", icon: "❄️" },
  77: { label: "دانه‌های برف", icon: "❄️" },
  80: { label: "رگبار خفیف", icon: "🌦️" },
  81: { label: "رگبار متوسط", icon: "🌧️" },
  82: { label: "رگبار شدید", icon: "⛈️" },
  95: { label: "رعد و برق", icon: "⛈️" },
  96: { label: "رعد و برق همراه با تگرگ خفیف", icon: "⛈️" },
  99: { label: "رعد و برق همراه با تگرگ شدید", icon: "⛈️" }
};

// Resolve weather code metadata with a safe fallback
function getWeatherInfo(code) {
  return WEATHER_CODE_MAP[code] || { label: "وضعیت نامشخص", icon: "🌡️" };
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
  currentWeatherEl.hidden = true;
  currentWeatherEl.replaceChildren();
  currentWeatherEl.classList.remove("day-theme", "night-theme");

  forecastSectionEl.hidden = true;
  forecastListEl.replaceChildren();
}

// Format ISO date into "امروز", "فردا", or Persian weekday name
function formatDayLabel(isoDate, index) {
  if (index === 0) {
    return "امروز";
  }
  if (index === 1) {
    return "فردا";
  }
  const dateObj = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(dateObj.getTime())) {
    return isoDate;
  }
  return new Intl.DateTimeFormat("fa-IR", { weekday: "long" }).format(dateObj);
}

// Build a unique cache key per city record
function getCityCacheKey(city) {
  return String(city.id ?? `${city.name}-${city.latitude}-${city.longitude}`);
}

// Format a human-readable city label with region and country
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
      handleCityPicked(candidateCities[idx]);
    });
    citySelectionEl.appendChild(btn);
  });

  citySelectionEl.hidden = false;
}

// Render current weather card and toggle day-theme / night-theme from is_day
function renderCurrentWeather(city, currentData) {
  const weatherInfo = getWeatherInfo(currentData.weather_code);
  const isDay = Number(currentData.is_day) === 1;

  currentWeatherEl.replaceChildren();
  currentWeatherEl.classList.remove("day-theme", "night-theme");
  currentWeatherEl.classList.add(isDay ? "day-theme" : "night-theme");

  const headerDiv = document.createElement("div");
  headerDiv.className = "current-weather-header";

  const cityHeading = document.createElement("h2");
  cityHeading.textContent = `هوای فعلی ${formatCityTitle(city)}`;

  const periodBadge = document.createElement("span");
  periodBadge.textContent = isDay ? "وضعیت روز" : "وضعیت شب";

  headerDiv.appendChild(cityHeading);
  headerDiv.appendChild(periodBadge);

  const tempBox = document.createElement("div");
  tempBox.className = "current-temp-box";

  const iconSpan = document.createElement("span");
  iconSpan.textContent = weatherInfo.icon;

  const tempSpan = document.createElement("span");
  tempSpan.textContent = `${Math.round(currentData.temperature_2m)}°C`;

  const descSpan = document.createElement("span");
  descSpan.textContent = weatherInfo.label;

  tempBox.appendChild(iconSpan);
  tempBox.appendChild(tempSpan);
  tempBox.appendChild(descSpan);

  const detailsDiv = document.createElement("div");
  detailsDiv.className = "current-details";

  const humiditySpan = document.createElement("span");
  humiditySpan.textContent = `رطوبت نسبی: ${currentData.relative_humidity_2m}%`;

  const windSpan = document.createElement("span");
  windSpan.textContent = `سرعت باد: ${currentData.wind_speed_10m} کیلومتر بر ساعت`;

  detailsDiv.appendChild(humiditySpan);
  detailsDiv.appendChild(windSpan);

  currentWeatherEl.appendChild(headerDiv);
  currentWeatherEl.appendChild(tempBox);
  currentWeatherEl.appendChild(detailsDiv);
  currentWeatherEl.hidden = false;
}

// Render seven-day forecast cards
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

    const maxEl = document.createElement("span");
    maxEl.textContent = `بیشینه: ${Math.round(maxTemps[i])}°`;

    const minEl = document.createElement("span");
    minEl.textContent = `کمینه: ${Math.round(minTemps[i])}°`;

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

// Render weather payload from either network or session cache
function displayWeatherPayload(payload, fromCache) {
  clearCitySelection();
  renderCurrentWeather(payload.city, payload.weather.current);
  renderForecast(payload.weather.daily);

  if (fromCache) {
    showStatus(`نمایش اطلاعات ذخیره‌شده از حافظه موقت برای «${formatCityTitle(payload.city)}».`, false);
  } else {
    hideStatus();
  }
}

// Fetch current and 7-day forecast weather for a selected city
async function fetchWeatherForCity(city) {
  const cacheKey = getCityCacheKey(city);
  if (weatherCache.has(cacheKey)) {
    displayWeatherPayload(weatherCache.get(cacheKey), true);
    return;
  }

  searchBtn.disabled = true;
  showStatus(`در حال دریافت وضعیت هوا برای «${formatCityTitle(city)}»...`, false);

  try {
    const params = new URLSearchParams({
      latitude: String(city.latitude),
      longitude: String(city.longitude),
      current: "temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,is_day",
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

    const payload = { city, weather: data };
    weatherCache.set(cacheKey, payload);
    displayWeatherPayload(payload, false);
  } catch (error) {
    hideWeatherSections();
    showStatus(`امکان دریافت اطلاعات هوا وجود ندارد: ${error.message}`, true);
  } finally {
    searchBtn.disabled = false;
  }
}

// Handle selection of one candidate city button
function handleCityPicked(city) {
  fetchWeatherForCity(city);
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
      count: "8",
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
      showStatus(`شهری با نام «${queryText}» پیدا نشد. نام دیگری را امتحان کنید.`, true);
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
    showStatus("لطفاً نام یک شهر را وارد کنید تا جستجو انجام شود.", true);
    cityInput.focus();
    return;
  }

  searchCity(trimmedQuery);
});
