"use strict";

const SETTINGS = Object.freeze({
  initialCash: 100000,
  tradingDays: 20,
  historyDays: 200,
  optionMaturityDays: 35,
  daysPerYear: 252,
  marketUpdateMs: 1000,
  intradayMoveMin: 0.001,
  intradayMoveMax: 0.003,
  intradayBurstProbability: 1 / 90,
  intradayBurstMoveMin: 0.01,
  intradayBurstMoveMax: 0.03,
  intradayBurstMinTicks: 5,
  intradayBurstMaxTicks: 10,
  riskFreeRate: 0.04,
  shareFee: 0.01,
  optionFee: 1.00,
  optionMultiplier: 100,
  initialShortMargin: 0.50,
  maintenanceShortMargin: 0.30,
  resetPassword: "FINN3101"
});

const MODULE_NAME = "Financial Derivatives & Financial Engineering";
const MODULE_FILENAME = "FINN3101_Financial_Derivatives_&_Financial_Engineering";
const COMPANIES = Object.freeze([
  { ticker: "ARCL", name: "ArcLight Systems", sector: "Technology", initial: 84, volatility: 0.27, drift: 0.05, description: "ArcLight Systems develops cloud software and data analytics tools for businesses. Its performance is influenced by corporate technology spending, competition and demand for digital services." },
  { ticker: "BMRK", name: "BlueMarsh Energy", sector: "Energy", initial: 62, volatility: 0.32, drift: 0.03, description: "BlueMarsh Energy produces and supplies energy to industrial and commercial customers. Its business is sensitive to energy prices, production costs and the transition towards lower-carbon sources." },
  { ticker: "CSTL", name: "Crestfield Consumer", sector: "Consumer", initial: 118, volatility: 0.20, drift: 0.04, description: "Crestfield Consumer sells household and personal-care products through retailers and online channels. Consumer spending, input costs and brand competition influence its results." },
  { ticker: "DVTA", name: "Devanta Health", sector: "Healthcare", initial: 94, volatility: 0.25, drift: 0.05, description: "Devanta Health develops and supplies medical products and healthcare technologies. Its prospects depend on product development, regulatory decisions and healthcare demand." },
  { ticker: "ELNX", name: "Elanix Robotics", sector: "Industrials", initial: 46, volatility: 0.36, drift: 0.07, description: "Elanix Robotics designs automation equipment and robotic systems for manufacturers. Demand depends on industrial investment, technology adoption and supply-chain conditions." },
  { ticker: "FRBN", name: "Fairbourne Bank", sector: "Financials", initial: 73, volatility: 0.23, drift: 0.04, description: "Fairbourne Bank provides lending, deposit and payment services to individuals and businesses. Interest rates, credit quality and economic activity are important to its performance." },
  { ticker: "GLMR", name: "Glenmere Materials", sector: "Materials", initial: 55, volatility: 0.29, drift: 0.03, description: "Glenmere Materials produces materials used in construction and manufacturing. Its business is exposed to commodity prices, energy costs and demand from industrial customers." },
  { ticker: "HBRX", name: "Harborix Logistics", sector: "Logistics", initial: 132, volatility: 0.22, drift: 0.04, description: "Harborix Logistics provides freight transport, warehousing and distribution services. Trade volumes, fuel costs and supply-chain disruptions can affect its operations." },
  { ticker: "IVRA", name: "Iverra Media", sector: "Communications", initial: 38, volatility: 0.34, drift: 0.06, description: "Iverra Media produces digital content and operates advertising-supported media platforms. Audience engagement, advertising budgets and competition for content shape its business." },
  { ticker: "KSTR", name: "Kestrel Networks", sector: "Technology", initial: 105, volatility: 0.28, drift: 0.06, description: "Kestrel Networks supplies networking infrastructure and connectivity services to organisations. Its results are influenced by network investment, technological change and cybersecurity needs." }
]);

const COMPANY_MAP = Object.fromEntries(COMPANIES.map((company) => [company.ticker, company]));
const AVERAGE_COMPANY_VOLATILITY = COMPANIES.reduce((sum, company) => sum + company.volatility, 0) / COMPANIES.length;
const SUBMISSION_STORAGE_KEY = "finn3101-multi-asset-simulator-v2";
const PRACTICE_STORAGE_KEY = "finn3101-multi-asset-simulator-practice-v2";
const SESSION_MODE_KEY = "finn3101-session-mode";
let sessionMode = "practice";
let STORAGE_KEY = PRACTICE_STORAGE_KEY;
let state;
let marketPaths;
let marketHistory;
let activityFilter = "ALL";
let toastTimer;
let chartResizeTimer;
let benchmarkCache;
let marketTimer;
let marketTimerStartedAt;
let closingStrategyKey = null;
let closingStrategyTicket = null;

const $ = (id) => document.getElementById(id);

function mulberry32(seed) {
  return function random() {
    let value = seed += 0x6D2B79F5;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function normalGenerator(random) {
  let spare = null;
  return function gaussian() {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return value;
    }
    let u = 0;
    let v = 0;
    while (u === 0) u = random();
    while (v === 0) v = random();
    const radius = Math.sqrt(-2 * Math.log(u));
    const angle = 2 * Math.PI * v;
    spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
}

function generateSeed() {
  if (window.crypto?.getRandomValues) {
    return window.crypto.getRandomValues(new Uint32Array(1))[0];
  }
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

function generateMarket(seed) {
  const random = mulberry32(seed >>> 0);
  const gaussian = normalGenerator(random);
  const paths = Object.fromEntries(COMPANIES.map((company) => [company.ticker, [company.initial]]));
  const idiosyncraticWeight = Math.sqrt(1 - 0.35 ** 2);

  for (let day = 1; day < SETTINGS.tradingDays; day += 1) {
    const marketShock = gaussian();
    for (const company of COMPANIES) {
      const prior = paths[company.ticker][day - 1];
      const shock = 0.35 * marketShock + idiosyncraticWeight * gaussian();
      const dailyReturn = (company.drift - 0.5 * company.volatility ** 2) / SETTINGS.daysPerYear
        + company.volatility / Math.sqrt(SETTINGS.daysPerYear) * shock;
      paths[company.ticker].push(prior * Math.exp(dailyReturn));
    }
  }
  return paths;
}

function generateMarketHistory(seed) {
  const gaussian = normalGenerator(mulberry32((seed ^ 0x9E3779B9) >>> 0));
  const paths = Object.fromEntries(COMPANIES.map((company) => {
    const values = new Array(SETTINGS.historyDays + 1);
    values[SETTINGS.historyDays] = company.initial;
    return [company.ticker, values];
  }));
  const idiosyncraticWeight = Math.sqrt(1 - 0.35 ** 2);

  // Work backwards from the existing Day 1 price without changing the live market stream.
  for (let day = SETTINGS.historyDays - 1; day >= 0; day -= 1) {
    const marketShock = gaussian();
    for (const company of COMPANIES) {
      const shock = 0.35 * marketShock + idiosyncraticWeight * gaussian();
      const dailyReturn = (company.drift - 0.5 * company.volatility ** 2) / SETTINGS.daysPerYear
        + company.volatility / Math.sqrt(SETTINGS.daysPerYear) * shock;
      paths[company.ticker][day] = paths[company.ticker][day + 1] * Math.exp(-dailyReturn);
    }
  }
  return paths;
}

function normalCdf(x) {
  const z = Math.abs(x) / Math.sqrt(2);
  if (z === 0) return 0.5;
  const gammaX = z * z;
  const a = 0.5;
  const logGammaHalf = Math.log(Math.sqrt(Math.PI));
  let gammaP;
  if (gammaX < a + 1) {
    let ap = a;
    let term = 1 / a;
    let sum = term;
    for (let i = 1; i <= 100; i += 1) {
      ap += 1;
      term *= gammaX / ap;
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-15) break;
    }
    gammaP = sum * Math.exp(-gammaX + a * Math.log(gammaX) - logGammaHalf);
  } else {
    const tiny = 1e-300;
    let b = gammaX + 1 - a;
    let c = 1 / tiny;
    let d = 1 / b;
    let fraction = d;
    for (let i = 1; i <= 100; i += 1) {
      const coefficient = -i * (i - a);
      b += 2;
      d = coefficient * d + b;
      if (Math.abs(d) < tiny) d = tiny;
      c = b + coefficient / c;
      if (Math.abs(c) < tiny) c = tiny;
      d = 1 / d;
      const change = d * c;
      fraction *= change;
      if (Math.abs(change - 1) < 1e-15) break;
    }
    gammaP = 1 - Math.exp(-gammaX + a * Math.log(gammaX) - logGammaHalf) * fraction;
  }
  return 0.5 * (1 + (x < 0 ? -gammaP : gammaP));
}

function normalPdf(x) {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

function blackScholes(stock, strike, expiry, volatility) {
  const rootT = Math.sqrt(expiry);
  const d1 = (Math.log(stock / strike) + (SETTINGS.riskFreeRate + 0.5 * volatility ** 2) * expiry) / (volatility * rootT);
  const d2 = d1 - volatility * rootT;
  const discount = Math.exp(-SETTINGS.riskFreeRate * expiry);
  const call = stock * normalCdf(d1) - strike * discount * normalCdf(d2);
  const put = strike * discount * normalCdf(-d2) - stock * normalCdf(-d1);
  return {
    call: Math.max(0, call),
    put: Math.max(0, put),
    callDelta: normalCdf(d1),
    putDelta: normalCdf(d1) - 1,
    gamma: normalPdf(d1) / (stock * volatility * rootT)
  };
}

function initialState(seed = generateSeed()) {
  return {
    version: 2,
    seed,
    dayIndex: 0,
    cash: SETTINGS.initialCash,
    positions: {},
    strategyPositions: {},
    strategyDraft: null,
    nextStrategyId: 1,
    orders: [],
    conditionalOrders: [],
    daySummaries: [],
    totalFees: 0,
    totalInterest: 0,
    realisedPnl: 0,
    marketOpenings: [],
    dailyClosingPrices: [],
    livePrices: null,
    intradayTick: 0,
    intradayBurst: null,
    marketTimeRemaining: SETTINGS.marketUpdateMs,
    marketIntervalMs: SETTINGS.marketUpdateMs,
    dayStartEquity: SETTINGS.initialCash,
    lastDailyPnl: 0,
    selectedTicker: COMPANIES[0].ticker,
    studentName: "",
    studentId: "",
    completed: false
  };
}

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved?.version === 2 && Number.isInteger(saved.seed) && saved.positions && Array.isArray(saved.orders)) {
      saved.studentName ??= "";
      saved.studentId ??= "";
      saved.strategyPositions ??= {};
      saved.strategyDraft ??= null;
      saved.nextStrategyId ??= 1;
      saved.conditionalOrders ??= [];
      saved.marketOpenings ??= [];
      saved.dailyClosingPrices ??= [];
      saved.livePrices ??= null;
      saved.intradayTick ??= 0;
      saved.intradayBurst ??= null;
      const oldInterval = saved.marketIntervalMs ?? 60000;
      saved.marketTimeRemaining = Math.max(0, Math.min(SETTINGS.marketUpdateMs,
        (saved.marketTimeRemaining ?? oldInterval) * SETTINGS.marketUpdateMs / oldInterval));
      saved.marketIntervalMs = SETTINGS.marketUpdateMs;
      return saved;
    }
  } catch (_) {
    localStorage.removeItem(STORAGE_KEY);
  }
  return initialState();
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function money(value) {
  const amount = Math.abs(value).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return value < -0.004 ? `−£${amount}` : `£${amount}`;
}

function signedMoney(value) {
  if (Math.abs(value) < 0.005) return "£0.00";
  return value > 0 ? `+${money(value)}` : money(value);
}

function integer(value) {
  return Number(value).toLocaleString("en-GB", { maximumFractionDigits: 0 });
}

function percent(value) {
  const sign = value > 0.0000001 ? "+" : "";
  return `${sign}${(value * 100).toFixed(2)}%`;
}

function round(value, digits = 6) {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function escapeHtml(text) {
  const node = document.createElement("div");
  node.textContent = String(text);
  return node.innerHTML;
}

function pnlClass(value) {
  return value > 0.004 ? "positive" : value < -0.004 ? "negative" : "";
}

function setPnl(id, value, signed = false) {
  const element = $(id);
  element.textContent = signed ? signedMoney(value) : money(value);
  element.classList.remove("positive", "negative");
  const className = pnlClass(value);
  if (className) element.classList.add(className);
}

function companyPrice(ticker, dayIndex) {
  if (dayIndex === undefined && state.livePrices) return state.livePrices[ticker];
  const day = dayIndex ?? state.dayIndex;
  return state.marketOpenings[day]?.[ticker] ?? marketPaths[ticker][day];
}

function companyChange(ticker) {
  const current = companyPrice(ticker);
  const prior = state.dayIndex === 0
    ? companyPrice(ticker, 0)
    : state.dailyClosingPrices[state.dayIndex - 1]?.[ticker] ?? companyPrice(ticker, state.dayIndex - 1);
  return { amount: current - prior, rate: current / prior - 1 };
}

function sim10Index() {
  let priorPrices = Object.fromEntries(COMPANIES.map((company) => [company.ticker, company.initial]));
  let priorLevel = 1000;
  const levelFrom = (prices) => priorLevel * COMPANIES.reduce((sum, company) =>
    sum + prices[company.ticker] / priorPrices[company.ticker], 0) / COMPANIES.length;
  for (let day = 0; day < state.dayIndex; day += 1) {
    const closingPrices = Object.fromEntries(COMPANIES.map((company) => [
      company.ticker, state.dailyClosingPrices[day]?.[company.ticker] ?? companyPrice(company.ticker, day)
    ]));
    priorLevel = levelFrom(closingPrices);
    priorPrices = closingPrices;
  }
  const level = levelFrom(Object.fromEntries(COMPANIES.map((company) => [company.ticker, companyPrice(company.ticker)])));
  return { level, change: level - priorLevel, rate: level / priorLevel - 1 };
}

function strikeStep(price) {
  if (price >= 100) return 5;
  if (price >= 50) return 2.5;
  return 1;
}

function baseStrikesFor(ticker) {
  const initial = COMPANY_MAP[ticker].initial;
  const step = strikeStep(initial);
  return [0.9, 1, 1.1].map((factor) => Math.round(initial * factor / step) * step);
}

function strikesFor(ticker) {
  const [low, middle, high] = baseStrikesFor(ticker);
  // Retain the original strikes and ensure equal butterfly wings around the middle.
  const wing = Math.max(middle - low, high - middle);
  const lower = middle - wing < low ? middle - wing : low - wing;
  const upper = middle + wing > high ? middle + wing : high + wing;
  return [lower, low, middle, high, upper];
}

function daysToExpiry(dayIndex = state.dayIndex) {
  return SETTINGS.optionMaturityDays - dayIndex;
}

function optionQuote(ticker, type, strike, dayIndex) {
  const company = COMPANY_MAP[ticker];
  const model = blackScholes(companyPrice(ticker, dayIndex), Number(strike),
    daysToExpiry(dayIndex) / SETTINGS.daysPerYear, company.volatility);
  return {
    price: type === "CALL" ? model.call : model.put,
    delta: type === "CALL" ? model.callDelta : model.putDelta,
    gamma: model.gamma
  };
}

function positionKey(ticker, type, strike = null) {
  return type === "SHARE" ? `${ticker}|SHARE` : `${ticker}|${type}|${Number(strike).toFixed(2)}`;
}

function instrumentPrice(position) {
  return position.type === "SHARE"
    ? companyPrice(position.ticker)
    : optionQuote(position.ticker, position.type, position.strike).price;
}

function multiplierFor(type) {
  return type === "SHARE" ? 1 : SETTINGS.optionMultiplier;
}

function feeFor(type, quantity) {
  return type === "SHARE" ? quantity * SETTINGS.shareFee : quantity * SETTINGS.optionFee;
}

const STRATEGY_NAMES = Object.freeze({
  STRADDLE: "Long straddle",
  STRANGLE: "Long strangle",
  BUTTERFLY: "Long call butterfly",
  BULL_CALL: "Bull call spread",
  BEAR_PUT: "Bear put spread",
  PUT_BUTTERFLY: "Long put butterfly"
});

const STRATEGY_OUTLOOKS = Object.freeze({
  STRADDLE: "Expects a large move in either direction.",
  STRANGLE: "Expects a large move beyond the two strikes.",
  BUTTERFLY: "Expects the share price to finish near the middle strike.",
  BULL_CALL: "Expects a moderate rise; expiry gains and losses are limited.",
  BEAR_PUT: "Expects a moderate fall; expiry gains and losses are limited.",
  PUT_BUTTERFLY: "Expects the share price to finish near the middle strike."
});

function strategyKey(ticker, type) {
  return `${ticker}|${type}`;
}

function strategyLegs(ticker, type) {
  const [low, middle, high] = baseStrikesFor(ticker);
  if (type === "STRADDLE") return [
    { type: "CALL", strike: middle, ratio: 1 },
    { type: "PUT", strike: middle, ratio: 1 }
  ];
  if (type === "STRANGLE") return [
    { type: "PUT", strike: low, ratio: 1 },
    { type: "CALL", strike: high, ratio: 1 }
  ];
  if (type === "BULL_CALL") return [
    { type: "CALL", strike: middle, ratio: 1 },
    { type: "CALL", strike: high, ratio: -1 }
  ];
  if (type === "BEAR_PUT") return [
    { type: "PUT", strike: middle, ratio: 1 },
    { type: "PUT", strike: low, ratio: -1 }
  ];
  if (type === "BUTTERFLY" || type === "PUT_BUTTERFLY") {
    const step = strikeStep(COMPANY_MAP[ticker].initial);
    const wing = type === "BUTTERFLY"
      ? Math.max(step, Math.round(COMPANY_MAP[ticker].initial * 0.1 / step) * step)
      : Math.max(middle - low, high - middle);
    const optionType = type === "BUTTERFLY" ? "CALL" : "PUT";
    return [
      { type: optionType, strike: middle - wing, ratio: 1 },
      { type: optionType, strike: middle, ratio: -2 },
      { type: optionType, strike: middle + wing, ratio: 1 }
    ];
  }
  throw new Error(`Unknown strategy: ${type}`);
}

function strategyLegDescription(legs) {
  return legs.map((leg) => `${leg.ratio > 0 ? "Buy" : "Sell"} ${Math.abs(leg.ratio)} ${leg.type === "SHARE" ? "share" : leg.type.toLowerCase()}${Math.abs(leg.ratio) === 1 ? "" : "s"}${leg.type === "SHARE" ? "" : ` at ${money(leg.strike)}`}`).join(" · ");
}

function strategyLegPrice(ticker, leg, snapshot = null) {
  if (!snapshot) return leg.type === "SHARE" ? companyPrice(ticker) : optionQuote(ticker, leg.type, leg.strike).price;
  if (leg.type === "SHARE") return snapshot.spot;
  const model = blackScholes(snapshot.spot, leg.strike,
    daysToExpiry(snapshot.dayIndex) / SETTINGS.daysPerYear, COMPANY_MAP[ticker].volatility);
  return leg.type === "CALL" ? model.call : model.put;
}

function customStrategyPrice(ticker, legs, snapshot = null) {
  return legs.reduce((total, leg) => total + leg.ratio * strategyLegPrice(ticker, leg, snapshot) * multiplierFor(leg.type), 0);
}

function strategyUnitPrice(ticker, legs) {
  return Math.max(0, customStrategyPrice(ticker, legs));
}

function strategyPositionPrice(position) {
  return position.type === "CUSTOM" ? customStrategyPrice(position.ticker, position.legs)
    : strategyUnitPrice(position.ticker, position.legs);
}

function strategyPositionName(position) {
  return position.type === "CUSTOM" ? position.name : STRATEGY_NAMES[position.type];
}

function validStrategyLegs(ticker, legs, units = 1) {
  return COMPANY_MAP[ticker] && Array.isArray(legs) && legs.length > 0
    && Number.isSafeInteger(units) && units > 0
    && legs.every((leg) => leg && ["SHARE", "CALL", "PUT"].includes(leg.type)
      && Number.isSafeInteger(leg.ratio) && leg.ratio !== 0
      && Number.isSafeInteger(Math.abs(leg.ratio) * units)
      && (leg.type === "SHARE" ? leg.strike === null : Number.isFinite(leg.strike) && leg.strike > 0));
}

function strategyFee(legs, quantity) {
  return legs.reduce((total, leg) => total + feeFor(leg.type, Math.abs(leg.ratio) * quantity), 0);
}

function strategyExpiryValue(legs, sharePrice) {
  return legs.reduce((total, leg) => total + leg.ratio * multiplierFor(leg.type)
    * (leg.type === "SHARE" ? sharePrice : Math.max(0, leg.type === "CALL" ? sharePrice - leg.strike : leg.strike - sharePrice)), 0);
}

function positionsValue() {
  const individual = Object.values(state.positions).reduce((total, position) => total + position.quantity * instrumentPrice(position) * multiplierFor(position.type), 0);
  return Object.values(state.strategyPositions).reduce((total, position) => total + position.quantity * strategyPositionPrice(position), individual);
}

function portfolioEquity() {
  return state.cash + positionsValue();
}

function shortExposure() {
  const individual = Object.values(state.positions).reduce((total, position) => total
    + Math.max(0, -position.quantity) * instrumentPrice(position) * multiplierFor(position.type), 0);
  return Object.values(state.strategyPositions).reduce((total, position) => total + (position.type === "CUSTOM"
    ? position.quantity * position.legs.reduce((sum, leg) => sum + Math.max(0, -leg.ratio)
      * strategyLegPrice(position.ticker, leg) * multiplierFor(leg.type), 0) : 0), individual);
}

function positionDescription(position) {
  if (position.type === "SHARE") return "Shares";
  return `${position.type === "CALL" ? "Call" : "Put"} · K ${money(position.strike)}`;
}

function populateCompanySelect() {
  const options = COMPANIES.map((company) => `<option value="${company.ticker}">${company.ticker} · ${company.name}</option>`).join("");
  $("orderCompany").innerHTML = options;
  $("strategyCompany").innerHTML = options;
  $("orderCompany").value = state.selectedTicker;
  $("strategyCompany").value = state.selectedTicker;
}

function populateStrikeSelect(preferred = null) {
  const ticker = $("orderCompany").value;
  const strikes = strikesFor(ticker);
  $("strikeSelect").innerHTML = strikes.map((strike) => `<option value="${strike}">${money(strike)}</option>`).join("");
  const desired = preferred !== null ? Number(preferred) : strikes[2];
  $("strikeSelect").value = String(strikes.includes(desired) ? desired : strikes[2]);
}

function renderPreviousDayMovers() {
  const day = state.completed ? state.dayIndex : state.dayIndex - 1;
  const note = $("marketMoversNote");
  const lists = $("marketMoversLists");
  const historicalPrices = (index) => Object.fromEntries(COMPANIES.map((company) =>
    [company.ticker, marketHistory[company.ticker]?.[index]]));
  const closing = day < 0 ? historicalPrices(SETTINGS.historyDays - 1) : state.dailyClosingPrices[day];
  const reference = day < 0 ? historicalPrices(SETTINGS.historyDays - 2)
    : day === 0 ? Object.fromEntries(COMPANIES.map((company) => [company.ticker, companyPrice(company.ticker, 0)]))
      : state.dailyClosingPrices[day - 1];
  if (!COMPANIES.every(({ ticker }) => Number.isFinite(closing?.[ticker]) && closing[ticker] > 0
    && Number.isFinite(reference?.[ticker]) && reference[ticker] > 0)) {
    note.textContent = day < 0 ? "Historical results are unavailable because prices are missing."
      : `Day ${day + 1} results are unavailable because saved closing prices are missing.`;
    lists.hidden = true;
    return;
  }

  note.textContent = day < 0 ? "Before Day 1 · simulated historical close vs previous close · select a company"
    : `Day ${day + 1} · close vs ${day === 0 ? "Day 1 opening" : "previous close"} · select a company`;
  lists.hidden = false;
  const changes = COMPANIES.map((company) => ({
    ...company, close: closing[company.ticker], rate: closing[company.ticker] / reference[company.ticker] - 1
  }));
  const renderList = (id, entries, empty, className) => {
    const element = $(id);
    const html = entries.length ? entries.map(({ ticker, name, close, rate }) =>
      `<button class="market-mover" type="button" data-ticker="${ticker}">
        <span class="market-mover-name"><strong>${ticker}</strong> · ${escapeHtml(name)}</span>
        <span class="market-mover-value">Close ${money(close)}<strong class="${className}">${percent(rate)}</strong></span>
      </button>`).join("") : `<p class="market-movers-empty">${empty}</p>`;
    if (element.dataset.content !== html) {
      element.innerHTML = html;
      element.dataset.content = html;
    }
  };
  renderList("marketGainers", changes.filter((change) => change.rate > 0)
    .sort((a, b) => b.rate - a.rate || a.ticker.localeCompare(b.ticker)).slice(0, 3), "No gains.", "positive");
  renderList("marketLosers", changes.filter((change) => change.rate < 0)
    .sort((a, b) => a.rate - b.rate || a.ticker.localeCompare(b.ticker)).slice(0, 3), "No losses.", "negative");
}

function renderCompanyGrid() {
  renderPreviousDayMovers();
  const index = sim10Index();
  const points = Math.abs(index.change).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  $("sim10Value").textContent = index.level.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = index.change >= 0.005 ? "+" : index.change <= -0.005 ? "−" : "";
  const rate = Math.abs(index.rate) < 0.00005 ? "0.00%" : percent(index.rate);
  $("sim10Change").textContent = `${sign}${points} pts · ${rate}`;
  $("sim10Change").className = index.change > 0.000001 ? "positive" : index.change < -0.000001 ? "negative" : "";
  const grid = $("companyGrid");
  if (!grid.children.length) {
    grid.innerHTML = COMPANIES.map((company) => `<button class="company-card" type="button" role="listitem" data-ticker="${company.ticker}">
      <span class="company-card-head"><span class="ticker">${company.ticker}</span><span class="sector">${company.sector}</span></span>
      <span class="company-name">${company.name}</span>
      <span class="company-card-foot"><span class="price"></span><span class="change"></span></span>
    </button>`).join("");
  }
  for (const card of grid.children) {
    const ticker = card.dataset.ticker;
    const change = companyChange(ticker);
    card.classList.toggle("selected", ticker === state.selectedTicker);
    card.setAttribute("aria-pressed", String(ticker === state.selectedTicker));
    card.querySelector(".price").textContent = money(companyPrice(ticker));
    const changeElement = card.querySelector(".change");
    changeElement.textContent = percent(change.rate);
    changeElement.className = `change ${pnlClass(change.rate)}`;
  }
}

function priceHistoryValues(ticker) {
  const values = marketHistory[ticker].slice(0, -1);
  for (let day = 0; day < state.dayIndex; day += 1) {
    values.push(state.dailyClosingPrices[day]?.[ticker] ?? companyPrice(ticker, day));
  }
  values.push(companyPrice(ticker));
  return values.slice(-(SETTINGS.historyDays + 1));
}

function dailyLogReturnValues(prices) {
  return prices.slice(1).map((price, index) => Math.log(price / prices[index]));
}

function chartNumber(value) {
  const magnitude = Math.abs(value);
  if (magnitude === 0) return "0";
  if (magnitude >= 0.01) return value.toFixed(2);
  if (magnitude >= 0.0001) return value.toFixed(4);
  return value.toExponential(1);
}

function renderReturnsChart(ticker, prices) {
  const chart = $("returnsChart");
  const width = Math.max(160, chart.clientWidth || 800);
  chart.setAttribute("viewBox", `0 0 ${width} 250`);
  const returns = dailyLogReturnValues(prices).map((value) => value * 100);
  const squares = returns.map((value) => value ** 2);
  const maxReturn = Math.max(0.000001, ...returns.map((value) => Math.abs(value))) * 1.1;
  const maxSquare = Math.max(0.000001, ...squares) * 1.1;
  const left = 78;
  const right = width - 18;
  const top = 29;
  const zero = 70;
  const bottom = 111;
  const squareTop = 158;
  const squareBottom = 232;
  const x = (index) => left + (index + 0.5) * (right - left) / returns.length;
  const bars = (values, baseline, valueToY, include = () => true) => values
    .map((value, index) => include(value) ? `M${x(index).toFixed(2)} ${baseline}V${valueToY(value).toFixed(2)}` : "")
    .join("");
  const returnY = (value) => zero - value / maxReturn * (zero - top);
  const squareY = (value) => squareBottom - value / maxSquare * (squareBottom - squareTop);
  const grid = (y, label, zeroLine = false) => `
    <line class="${zeroLine ? "returns-zero" : "chart-grid"}" x1="${left}" y1="${y}" x2="${right}" y2="${y}"/>
    <text class="chart-axis-label" x="${left - 10}" y="${y + 4}" text-anchor="end">${label}</text>`;
  const barWidth = Math.min(2.2, (right - left) / returns.length * 0.7);
  chart.innerHTML = `
    <text class="chart-axis-label" x="${left}" y="14">Daily log return (%)</text>
    ${grid(top, chartNumber(maxReturn))}
    ${grid(zero, "0", true)}
    ${grid(bottom, chartNumber(-maxReturn))}
    <path class="returns-bar-positive" stroke-width="${barWidth}" d="${bars(returns, zero, returnY, (value) => value > 0)}"/>
    <path class="returns-bar-negative" stroke-width="${barWidth}" d="${bars(returns, zero, returnY, (value) => value < 0)}"/>
    <text class="chart-axis-label" x="${left}" y="143">Squared log return (%²)</text>
    ${grid(squareTop, chartNumber(maxSquare))}
    ${grid(squareBottom, "0", true)}
    <path class="returns-bar-squared" stroke-width="${barWidth}" d="${bars(squares, squareBottom, squareY, (value) => value > 0)}"/>`;
  const latest = returns.at(-1);
  chart.setAttribute("aria-label", `${COMPANY_MAP[ticker].name}: ${returns.length} daily log returns and squared log returns. Most recent log return ${chartNumber(latest)} percent; squared log return ${chartNumber(squares.at(-1))} percent squared${state.completed ? "." : ", currently live."}`);
}

function renderChart(ticker) {
  const values = priceHistoryValues(ticker);
  const chart = $("priceChart");
  const width = Math.max(160, chart.clientWidth || 800);
  chart.setAttribute("viewBox", `0 0 ${width} 190`);
  const height = 190;
  const left = 78;
  const right = width - 18;
  const padding = 16;
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const spread = Math.max(maximum - minimum, maximum * 0.02);
  const low = Math.max(0, minimum - spread * 0.28);
  const high = maximum + spread * 0.28;
  const points = values.map((value, index) => ({
    x: left + index * (right - left) / (values.length - 1),
    y: padding + (high - value) * (height - 2 * padding) / (high - low)
  }));
  const line = points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
  const area = `${left},${height - padding} ${line} ${right},${height - padding}`;
  const last = points.at(-1);
  const grid = Array.from({ length: 3 }, (_, index) => {
    const y = padding + (height - 2 * padding) * index / 2;
    const price = high - (high - low) * index / 2;
    return `<line class="chart-grid" x1="${left}" y1="${y}" x2="${right}" y2="${y}"/>
      <text class="chart-axis-label" x="${left - 10}" y="${y + 4}" text-anchor="end">${money(price)}</text>`;
  }).join("");
  chart.innerHTML = `
    <defs><linearGradient id="areaGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#a84e93" stop-opacity=".22"/><stop offset="100%" stop-color="#a84e93" stop-opacity="0"/></linearGradient></defs>
    ${grid}
    <polygon class="chart-area" points="${area}"/>
    <polyline class="chart-line" points="${line}"/>
    <circle class="chart-point" cx="${last.x}" cy="${last.y}" r="5"/>`;
  chart.setAttribute("aria-label", `${COMPANY_MAP[ticker].name}: simulated prices over the last ${SETTINGS.historyDays} trading days to Day ${state.dayIndex + 1}`);
  $("priceRange").textContent = `${money(minimum)} — ${money(maximum)}`;
  $("chartCurrentDay").textContent = `Day ${state.dayIndex + 1} (current)`;
  renderReturnsChart(ticker, values);
}

function renderSelectedInstrument() {
  const company = COMPANY_MAP[state.selectedTicker];
  const price = companyPrice(company.ticker);
  const change = companyChange(company.ticker);
  $("companyTicker").textContent = company.ticker;
  $("companySector").textContent = company.sector;
  $("instrumentTitle").textContent = company.name;
  $("companyDescription").textContent = company.description;
  $("selectedPrice").textContent = money(price);
  $("selectedChange").textContent = `${signedMoney(change.amount)} · ${percent(change.rate)}`;
  $("selectedChange").className = pnlClass(change.rate);
  $("shareQuote").textContent = money(price);
  $("shareChange").textContent = percent(change.rate);
  $("shareChange").className = pnlClass(change.rate);
  $("shareVolatility").textContent = `${(company.volatility * 100).toFixed(1)}%`;
  $("expiryDays").textContent = String(daysToExpiry());
  renderChart(company.ticker);

  const chain = $("optionChainBody");
  if (chain.dataset.ticker !== company.ticker) {
    chain.innerHTML = strikesFor(company.ticker).map((strike) => `<tr data-strike="${strike}">
      <td></td><td></td><td><button class="chain-trade" type="button" data-ticker="${company.ticker}" data-type="CALL" data-strike="${strike}">Trade</button></td>
      <td class="strike-cell">${money(strike)}</td>
      <td><button class="chain-trade" type="button" data-ticker="${company.ticker}" data-type="PUT" data-strike="${strike}">Trade</button></td><td></td><td></td>
    </tr>`).join("");
    chain.dataset.ticker = company.ticker;
  }
  for (const row of chain.children) {
    const strike = Number(row.dataset.strike);
    const call = optionQuote(company.ticker, "CALL", strike);
    const put = optionQuote(company.ticker, "PUT", strike);
    row.children[0].textContent = call.delta.toFixed(4);
    row.children[1].textContent = money(call.price);
    row.children[5].textContent = money(put.price);
    row.children[6].textContent = put.delta.toFixed(4);
  }
}

function renderMetrics() {
  const positionValue = positionsValue();
  const equity = state.cash + positionValue;
  $("headerDay").textContent = `${String(state.dayIndex + 1).padStart(2, "0")} / ${SETTINGS.tradingDays}`;
  $("headerEquity").textContent = money(equity);
  $("dayLabel").textContent = `Day ${String(state.dayIndex + 1).padStart(2, "0")} of ${SETTINGS.tradingDays}`;
  $("scenarioLabel").textContent = `Scenario ${state.seed.toString(16).toUpperCase().padStart(8, "0")}`;
  $("progressBar").style.width = `${(state.dayIndex + 1) / SETTINGS.tradingDays * 100}%`;
  $("endDayButton").textContent = state.dayIndex === SETTINGS.tradingDays - 1 ? "Finish and liquidate" : `End Day ${state.dayIndex + 1}`;
  $("endDayButton").disabled = state.completed;
  $("cashMetric").textContent = money(state.cash);
  $("positionsMetric").textContent = money(positionValue);
  $("equityMetric").textContent = money(equity);
  setPnl("totalPnlMetric", equity - SETTINGS.initialCash);
  setPnl("dailyPnlMetric", state.lastDailyPnl, true);
  $("feesMetric").textContent = money(state.totalFees);
  const exposure = shortExposure();
  $("shortExposure").textContent = money(exposure);
  $("initialMargin").textContent = money(exposure * SETTINGS.initialShortMargin);
  $("maintenanceMargin").textContent = money(exposure * SETTINGS.maintenanceShortMargin);
}

function renderPortfolio() {
  const positions = Object.values(state.positions).sort((a, b) => a.ticker.localeCompare(b.ticker) || a.type.localeCompare(b.type) || (a.strike ?? 0) - (b.strike ?? 0));
  const strategies = Object.entries(state.strategyPositions)
    .map(([key, position]) => ({ ...position, key }))
    .sort((a, b) => a.ticker.localeCompare(b.ticker) || strategyPositionName(a).localeCompare(strategyPositionName(b)) || a.key.localeCompare(b.key));
  const count = positions.length + strategies.length;
  $("positionCount").textContent = `${count} open ${count === 1 ? "position" : "positions"}`;
  const body = $("portfolioBody");
  const signature = JSON.stringify([
    ...positions.map((position) => [positionKey(position.ticker, position.type, position.strike), Math.sign(position.quantity)]),
    ...strategies.map((position) => [position.key, position.name, position.legs])
  ]);
  if (body.dataset.signature === signature) {
    [...positions, ...strategies].forEach((position, index) => {
      const strategy = index >= positions.length;
      const price = strategy ? strategyPositionPrice(position) : instrumentPrice(position);
      const multiplier = strategy ? 1 : multiplierFor(position.type);
      const unrealised = position.quantity * (price - position.averageCost) * multiplier;
      const cells = body.children[index].children;
      cells[2].textContent = integer(position.quantity);
      cells[3].textContent = money(position.averageCost);
      cells[4].textContent = money(price);
      cells[5].textContent = money(position.quantity * price * multiplier);
      cells[6].className = pnlClass(unrealised);
      cells[6].textContent = signedMoney(unrealised);
    });
    return;
  }
  body.dataset.signature = signature;
  if (!count) {
    body.innerHTML = '<tr class="empty-row"><td colspan="8">No open positions. Select a company and place your first order.</td></tr>';
    return;
  }
  body.innerHTML = positions.map((position) => {
    const price = instrumentPrice(position);
    const multiplier = multiplierFor(position.type);
    const marketValue = position.quantity * price * multiplier;
    const unrealised = position.quantity * (price - position.averageCost) * multiplier;
    return `<tr>
      <td><span class="instrument-name">${position.ticker}</span><span class="instrument-meta">${COMPANY_MAP[position.ticker].name}</span></td>
      <td><span class="instrument-name">${positionDescription(position)}${position.quantity < 0 ? " · Short" : ""}</span><span class="instrument-meta">${position.type === "SHARE" ? "1×" : "100×"} multiplier</span></td>
      <td>${integer(position.quantity)}</td><td>${money(position.averageCost)}</td><td>${money(price)}</td><td>${money(marketValue)}</td>
      <td class="${pnlClass(unrealised)}">${signedMoney(unrealised)}</td>
      <td><button class="close-position" type="button" data-key="${positionKey(position.ticker, position.type, position.strike)}">Close</button></td>
    </tr>`;
  }).join("") + strategies.map((position) => {
    const price = strategyPositionPrice(position);
    const marketValue = position.quantity * price;
    const unrealised = position.quantity * (price - position.averageCost);
    return `<tr>
      <td><span class="instrument-name">${position.ticker}</span><span class="instrument-meta">${COMPANY_MAP[position.ticker].name}</span></td>
      <td><span class="instrument-name">${escapeHtml(strategyPositionName(position))}</span><span class="instrument-meta">${escapeHtml(strategyLegDescription(position.legs))}</span></td>
      <td>${integer(position.quantity)}</td><td>${money(position.averageCost)}</td><td>${money(price)}</td><td>${money(marketValue)}</td>
      <td class="${pnlClass(unrealised)}">${signedMoney(unrealised)}</td>
      <td><button class="close-strategy" type="button" data-key="${escapeHtml(position.key)}">Close</button></td>
    </tr>`;
  }).join("");
}

function renderActivity() {
  const orders = activityFilter === "TODAY" ? state.orders.filter((order) => order.day === state.dayIndex + 1) : state.orders;
  $("orderCount").textContent = `${orders.length} ${orders.length === 1 ? "order" : "orders"}`;
  if (!orders.length) {
    $("activityBody").innerHTML = `<tr class="empty-row"><td colspan="9">${activityFilter === "TODAY" ? "No orders have been placed today." : "Executed orders will appear here."}</td></tr>`;
    return;
  }
  $("activityBody").innerHTML = [...orders].reverse().map((order) => `<tr>
    <td>${String(order.day).padStart(2, "0")}</td><td>${order.ticker}</td><td>${escapeHtml(order.instrument)}</td>
    <td class="${order.side === "BUY" ? "side-buy" : "side-sell"}">${order.side}</td><td>${integer(order.quantity)}</td>
    <td>${money(order.price)}</td><td>${money(order.grossValue)}</td><td>${money(order.fee)}</td><td>${escapeHtml(order.reason)}</td>
  </tr>`).join("");
}

function renderConditionalOrders() {
  const pending = state.conditionalOrders.filter((order) => order.status === "PENDING").length;
  $("conditionalCount").textContent = `${pending} pending`;
  const body = $("conditionalBody");
  const signature = JSON.stringify(state.conditionalOrders);
  if (body.dataset.signature === signature) return;
  body.dataset.signature = signature;
  if (!state.conditionalOrders.length) {
    body.innerHTML = '<tr class="empty-row"><td colspan="8">No limit or stop-loss orders.</td></tr>';
    return;
  }
  body.innerHTML = [...state.conditionalOrders].reverse().map((order) => {
    const instrument = order.kind === "STRATEGY"
      ? strategyPositionName(order) : positionDescription(order);
    const status = { PENDING: "Pending", FILLED: "Filled", REJECTED: "Rejected", CANCELLED: "Cancelled", EXPIRED: "Expired" }[order.status];
    return `<tr>
      <td>${integer(order.day)}</td><td>${escapeHtml(order.ticker)} · ${escapeHtml(instrument)}</td>
      <td>${order.side}</td><td>${order.orderType === "LIMIT" ? "Limit" : "Stop loss"}</td>
      <td>${integer(order.quantity)}</td><td>${money(order.triggerPrice)}</td>
      <td><span class="instrument-name">${status}</span>${order.message ? `<span class="instrument-meta">${escapeHtml(order.message)}</span>` : ""}</td>
      <td>${order.status === "PENDING" ? `<button class="close-position cancel-order" type="button" data-order-id="${order.id}">Cancel</button>` : ""}</td>
    </tr>`;
  }).join("");
}

function benchmarkResults() {
  const closedDays = state.daySummaries.length;
  if (benchmarkCache?.seed === state.seed && benchmarkCache.closedDays === closedDays) return benchmarkCache.results;

  let cash = SETTINGS.initialCash;
  const positions = COMPANIES.flatMap((company) => ["SHARE", "CALL", "PUT"].map((type) => ({
    ticker: company.ticker,
    type,
    strike: type === "SHARE" ? null : baseStrikesFor(company.ticker)[1],
    weight: (type === "SHARE" ? 0.5 : 0.25) / COMPANIES.length,
    quantity: 0
  })));
  const summaries = [];
  let previousEquity = SETTINGS.initialCash;
  let totalOrders = 0;
  let totalFees = 0;
  let totalInterest = 0;
  const unitValue = (position, day, live = false) => (position.type === "SHARE"
    ? companyPrice(position.ticker, live ? undefined : day)
    : optionQuote(position.ticker, position.type, position.strike, live ? undefined : day).price) * multiplierFor(position.type);
  const equityAt = (day) => cash + positions.reduce((sum, position) => sum + position.quantity * unitValue(position, day), 0);

  for (let day = 0; day < closedDays; day += 1) {
    const openingEquity = Math.max(0, equityAt(day));
    const targets = positions.map((position) => {
      const value = unitValue(position, day);
      const budget = openingEquity * position.weight;
      return { position, value, budget, quantity: value > 0 ? Math.floor(budget / value) : 0 };
    });

    for (const target of targets) {
      const quantity = Math.max(0, target.position.quantity - target.quantity);
      const fee = feeFor(target.position.type, quantity);
      cash += quantity * target.value - fee;
      target.position.quantity -= quantity;
      if (quantity) totalOrders += 1;
      totalFees += fee;
    }
    for (const target of targets) {
      const fee = feeFor(target.position.type, 1);
      const remainingBudget = Math.max(0, target.budget - target.position.quantity * target.value);
      const quantity = Math.max(0, Math.min(
        target.quantity - target.position.quantity,
        Math.floor(remainingBudget / (target.value + fee)),
        Math.floor(cash / (target.value + fee))
      ));
      cash -= quantity * (target.value + fee);
      target.position.quantity += quantity;
      if (quantity) totalOrders += 1;
      totalFees += quantity * fee;
    }

    if (day < SETTINGS.tradingDays - 1) {
      const interest = cash * Math.expm1(SETTINGS.riskFreeRate / SETTINGS.daysPerYear);
      cash += interest;
      totalInterest += interest;
    } else {
      for (const position of positions) {
        const fee = feeFor(position.type, position.quantity);
        cash += position.quantity * unitValue(position, day, state.dayIndex === day) - fee;
        if (position.quantity) totalOrders += 1;
        totalFees += fee;
        position.quantity = 0;
      }
    }
    const closingEquity = equityAt(Math.min(day + 1, SETTINGS.tradingDays - 1));
    summaries.push({ day: day + 1, closingEquity, dailyPnl: closingEquity - previousEquity, totalOrders, totalFees, totalInterest });
    previousEquity = closingEquity;
  }

  benchmarkCache = { seed: state.seed, closedDays, results: summaries };
  return summaries;
}

function benchmarkSeries() {
  const summaries = benchmarkResults();
  return summaries.length
    ? [{ day: 0, value: SETTINGS.initialCash }, ...summaries.map((summary) => ({ day: summary.day, value: summary.closingEquity }))]
    : [];
}

function equitySeries() {
  const series = [{ day: 0, value: SETTINGS.initialCash }];
  for (const summary of state.daySummaries) series.push({ day: summary.day, value: summary.closingEquity });
  if (!state.completed) {
    const current = { day: state.dayIndex + 1, value: portfolioEquity(), live: true };
    if (series.at(-1).day === current.day) series[series.length - 1] = current;
    else series.push(current);
  }
  return series;
}

function dailyPnlSeries() {
  const series = state.daySummaries.map((summary) => ({ day: summary.day, value: summary.dailyPnl }));
  if (!state.completed) series.push({ day: state.dayIndex + 1, value: portfolioEquity() - state.dayStartEquity, live: true });
  return series;
}

function compactMoney(value) {
  const absolute = Math.abs(value);
  if (absolute >= 1000000) return `${value < 0 ? "−" : ""}£${(absolute / 1000000).toFixed(1)}m`;
  if (absolute >= 1000) return `${value < 0 ? "−" : ""}£${(absolute / 1000).toFixed(1)}k`;
  return money(value);
}

function prepareCanvas(canvas, fallbackWidth = 680, height = 270) {
  const width = Math.max(320, Math.floor(canvas.clientWidth || fallbackWidth));
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext("2d");
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  return { context, width, height };
}

function chartPlot(rect) {
  return { x: rect.x + 66, y: rect.y + 18, width: rect.width - 84, height: rect.height - 56 };
}

const LIGHT_CHART_PALETTE = Object.freeze({
  grid: "#dfe3e8", label: "#68717b", baseline: "#aab1b8", student: "#68246d",
  benchmark: "#176c9a", livePoint: "#fff", areaTop: "rgba(104,36,109,.24)",
  areaBottom: "rgba(104,36,109,0)", positive: "8,122,91", negative: "173,48,67",
  studentRgb: "104,36,109"
});
const DARK_CHART_PALETTE = Object.freeze({
  grid: "#45505f", label: "#b6bfce", baseline: "#8e9aab", student: "#dda6e5",
  benchmark: "#78c5f2", livePoint: "#19212c", areaTop: "rgba(221,166,229,.25)",
  areaBottom: "rgba(221,166,229,0)", positive: "110,214,173", negative: "255,154,171",
  studentRgb: "221,166,229"
});

function drawChartGrid(context, plot, yTicks, yFormatter, palette) {
  context.save();
  context.font = "12px Inter, system-ui, sans-serif";
  context.textAlign = "right";
  context.textBaseline = "middle";
  for (const tick of yTicks) {
    context.strokeStyle = palette.grid;
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(plot.x, tick.y);
    context.lineTo(plot.x + plot.width, tick.y);
    context.stroke();
    context.fillStyle = palette.label;
    context.fillText(yFormatter(tick.value), plot.x - 9, tick.y);
  }
  context.textAlign = "center";
  context.textBaseline = "top";
  for (const day of [0, 5, 10, 15, 20]) {
    const x = plot.x + day / SETTINGS.tradingDays * plot.width;
    context.fillText(day === 0 ? "Start" : `Day ${day}`, x, plot.y + plot.height + 10);
  }
  context.restore();
}

function drawEquityPlot(context, rect, series, benchmark, palette = LIGHT_CHART_PALETTE) {
  const plot = chartPlot(rect);
  const values = [...series, ...benchmark].map((point) => point.value).concat(SETTINGS.initialCash);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const padding = Math.max((rawMax - rawMin) * 0.18, SETTINGS.initialCash * 0.0025);
  const minimum = rawMin - padding;
  const maximum = rawMax + padding;
  const yFor = (value) => plot.y + (maximum - value) / (maximum - minimum) * plot.height;
  const xFor = (day) => plot.x + day / SETTINGS.tradingDays * plot.width;
  const ticks = Array.from({ length: 5 }, (_, index) => {
    const value = minimum + (maximum - minimum) * index / 4;
    return { value, y: yFor(value) };
  });
  drawChartGrid(context, plot, ticks, compactMoney, palette);

  context.save();
  context.setLineDash([6, 5]);
  context.strokeStyle = palette.baseline;
  context.beginPath();
  context.moveTo(plot.x, yFor(SETTINGS.initialCash));
  context.lineTo(plot.x + plot.width, yFor(SETTINGS.initialCash));
  context.stroke();
  context.restore();

  const gradient = context.createLinearGradient(0, plot.y, 0, plot.y + plot.height);
  gradient.addColorStop(0, palette.areaTop);
  gradient.addColorStop(1, palette.areaBottom);
  context.beginPath();
  series.forEach((point, index) => {
    const x = xFor(point.day);
    const y = yFor(point.value);
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
  const last = series.at(-1);
  context.lineTo(xFor(last.day), plot.y + plot.height);
  context.lineTo(xFor(series[0].day), plot.y + plot.height);
  context.closePath();
  context.fillStyle = gradient;
  context.fill();

  context.beginPath();
  series.forEach((point, index) => {
    const x = xFor(point.day);
    const y = yFor(point.value);
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
  context.strokeStyle = palette.student;
  context.lineWidth = 3;
  context.lineJoin = "round";
  context.lineCap = "round";
  context.stroke();

  for (const point of series) {
    context.beginPath();
    context.arc(xFor(point.day), yFor(point.value), point.live ? 5 : 3.5, 0, Math.PI * 2);
    context.fillStyle = point.live ? palette.livePoint : palette.student;
    context.fill();
    context.strokeStyle = palette.student;
    context.lineWidth = 2;
    context.stroke();
  }

  if (benchmark.length) {
    context.save();
    context.beginPath();
    benchmark.forEach((point, index) => {
      if (index === 0) context.moveTo(xFor(point.day), yFor(point.value));
      else context.lineTo(xFor(point.day), yFor(point.value));
    });
    context.strokeStyle = palette.benchmark;
    context.lineWidth = 3;
    context.setLineDash([7, 4]);
    context.stroke();
    context.restore();
  }
}

function drawDailyPnlPlot(context, rect, series, benchmark = null, palette = LIGHT_CHART_PALETTE) {
  const plot = chartPlot(rect);
  const maximumAbsolute = Math.max(100, ...series.map((point) => Math.abs(point.value)),
    ...(benchmark ?? []).map((point) => Math.abs(point.value))) * 1.15;
  const yFor = (value) => plot.y + (maximumAbsolute - value) / (2 * maximumAbsolute) * plot.height;
  const ticks = [-maximumAbsolute, -maximumAbsolute / 2, 0, maximumAbsolute / 2, maximumAbsolute]
    .map((value) => ({ value, y: yFor(value) }));
  drawChartGrid(context, plot, ticks, compactMoney, palette);
  const slot = plot.width / SETTINGS.tradingDays;
  const barWidth = Math.max(4, slot * (benchmark ? 0.32 : 0.62));
  const zeroY = yFor(0);
  const drawBars = (points, isBenchmark) => {
    for (const point of points) {
      const centre = plot.x + (point.day - 0.5) * slot;
      const x = benchmark ? centre + (isBenchmark ? 0 : -barWidth) : centre - barWidth / 2;
      const valueY = yFor(point.value);
      context.fillStyle = benchmark
        ? (isBenchmark ? palette.benchmark : `rgba(${palette.studentRgb},${point.live ? 0.4 : 0.9})`)
        : (point.value >= 0
          ? `rgba(${palette.positive},${point.live ? 0.45 : 0.88})`
          : `rgba(${palette.negative},${point.live ? 0.45 : 0.88})`);
      context.fillRect(x, Math.min(valueY, zeroY), barWidth, Math.max(1, Math.abs(zeroY - valueY)));
    }
  };
  drawBars(series, false);
  if (benchmark) drawBars(benchmark, true);
  context.strokeStyle = palette.label;
  context.lineWidth = 1.25;
  context.beginPath();
  context.moveTo(plot.x, zeroY);
  context.lineTo(plot.x + plot.width, zeroY);
  context.stroke();
}

function drawPerformanceCharts() {
  const equityCanvas = $("equityChart");
  const dailyCanvas = $("dailyPnlChart");
  if (!equityCanvas || !dailyCanvas) return;
  const palette = document.documentElement.dataset.theme === "dark" ? DARK_CHART_PALETTE : LIGHT_CHART_PALETTE;
  const equity = prepareCanvas(equityCanvas);
  drawEquityPlot(equity.context, { x: 0, y: 0, width: equity.width, height: equity.height }, equitySeries(), benchmarkSeries(), palette);
  const daily = prepareCanvas(dailyCanvas);
  drawDailyPnlPlot(daily.context, { x: 0, y: 0, width: daily.width, height: daily.height }, dailyPnlSeries(), null, palette);
}

function renderPerformance() {
  $("reportScenario").textContent = state.seed.toString(16).toUpperCase().padStart(8, "0");
  if ($("studentName").value !== state.studentName) $("studentName").value = state.studentName;
  if ($("studentId").value !== state.studentId) $("studentId").value = state.studentId;
  $("chartEquityValue").textContent = money(portfolioEquity());
  setPnl("chartDailyValue", state.completed ? state.lastDailyPnl : portfolioEquity() - state.dayStartEquity, true);
  const student = state.daySummaries.at(-1);
  const benchmark = benchmarkResults().at(-1);
  $("comparisonPending").hidden = Boolean(benchmark);
  $("comparisonTable").hidden = !benchmark;
  if (benchmark) {
    $("comparisonDay").textContent = `Day ${benchmark.day} close`;
    $("studentCloseEquity").textContent = money(student.closingEquity);
    setPnl("studentCloseDaily", student.dailyPnl, true);
    setPnl("studentCloseTotal", student.closingEquity - SETTINGS.initialCash, true);
    $("benchmarkCloseEquity").textContent = money(benchmark.closingEquity);
    setPnl("benchmarkCloseDaily", benchmark.dailyPnl, true);
    setPnl("benchmarkCloseTotal", benchmark.closingEquity - SETTINGS.initialCash, true);
  }
  requestAnimationFrame(drawPerformanceCharts);
}

function drawReportTitle(context, text, x, y) {
  context.fillStyle = "#20242a";
  context.font = "600 27px Georgia, serif";
  context.fillText(text, x, y);
}

function reportMetrics(summaries, orders = null) {
  if (!summaries.length) return null;
  const last = summaries.at(-1);
  let peak = SETTINGS.initialCash;
  let maxDrawdown = 0;
  for (const summary of summaries) {
    peak = Math.max(peak, summary.closingEquity);
    maxDrawdown = Math.max(maxDrawdown, (peak - summary.closingEquity) / peak);
  }
  const periodOrders = orders?.filter((order) => order.day <= last.day);
  return {
    equity: last.closingEquity,
    pnl: last.closingEquity - SETTINGS.initialCash,
    orders: periodOrders ? periodOrders.length : last.totalOrders,
    fees: periodOrders ? periodOrders.reduce((sum, order) => sum + order.fee, 0) : last.totalFees,
    interest: periodOrders ? summaries.reduce((sum, summary) => sum + summary.interest, 0) : last.totalInterest,
    positiveDays: summaries.filter((summary) => summary.dailyPnl > 0).length,
    maxDrawdown
  };
}

function downloadPerformanceReport() {
  state.studentName = $("studentName").value.trim();
  state.studentId = $("studentId").value.trim();
  if (!state.studentName || !state.studentId) {
    if ($("completeDialog").open) $("completeDialog").close();
    showToast("Enter the student name and student ID before downloading the report.");
    $(state.studentName ? "studentId" : "studentName").focus();
    return;
  }
  saveState();

  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 1030;
  const context = canvas.getContext("2d");
  context.fillStyle = "#f5f6f9";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#68246d";
  context.fillRect(0, 0, canvas.width, 110);
  context.fillStyle = "#ffffff";
  context.font = "700 17px Inter, system-ui, sans-serif";
  context.fillText(`FINN3101 · ${MODULE_NAME}`, 48, 34);
  context.font = "500 34px Georgia, serif";
  context.fillText("Trading Performance Report", 48, 80);
  context.textAlign = "right";
  context.font = "600 18px Inter, system-ui, sans-serif";
  context.fillText(`Scenario ${state.seed.toString(16).toUpperCase().padStart(8, "0")}`, 1552, 40);
  context.font = "16px Inter, system-ui, sans-serif";
  context.fillStyle = "rgba(255,255,255,.8)";
  context.fillText(`${sessionMode === "practice" ? "Practice session" : "Submission session"} · ${state.completed ? "Final 20-day report" : `Live report · Day ${state.dayIndex + 1}`}`, 1552, 73);
  context.textAlign = "left";

  context.fillStyle = "#20242a";
  context.font = "700 18px Inter, system-ui, sans-serif";
  context.fillText(state.studentName, 48, 145, 340);
  context.font = "16px Inter, system-ui, sans-serif";
  context.fillText(`ID: ${state.studentId}`, 420, 145, 360);
  context.textAlign = "right";
  context.fillStyle = "#68717b";
  context.fillText(`Report date: ${new Date().toLocaleDateString("en-GB")}`, 1552, 145);
  context.textAlign = "left";

  const benchmarkSummaries = benchmarkResults();
  const studentMetrics = reportMetrics(state.daySummaries, state.orders);
  const benchmarkMetrics = reportMetrics(benchmarkSummaries);
  const closedDays = state.daySummaries.length;
  drawReportTitle(context, `Closed-day comparison · ${closedDays} of ${SETTINGS.tradingDays} days`, 48, 197);
  context.fillStyle = "#68717b";
  context.font = "15px Inter, system-ui, sans-serif";
  context.textAlign = "right";
  context.fillText(state.completed
    ? "Both portfolios started at £100,000"
    : `Live student equity: ${money(portfolioEquity())} · Orders to date: ${integer(state.orders.length)}`, 1552, 197);
  context.textAlign = "left";

  const cards = studentMetrics ? [
    ["STUDENT EQUITY", money(studentMetrics.equity), `P&L ${signedMoney(studentMetrics.pnl)}`, "#68246d"],
    ["BENCHMARK EQUITY", money(benchmarkMetrics.equity), `P&L ${signedMoney(benchmarkMetrics.pnl)}`, "#176c9a"],
    ["STUDENT RETURN", percent(studentMetrics.pnl / SETTINGS.initialCash),
      `vs benchmark: ${percent((studentMetrics.pnl - benchmarkMetrics.pnl) / SETTINGS.initialCash).replace("%", "")} pp`, "#68246d"],
    ["BENCHMARK RETURN", percent(benchmarkMetrics.pnl / SETTINGS.initialCash), "Return from initial equity", "#176c9a"]
  ] : [
    ["STUDENT EQUITY", "—", "Available after Day 1 closes", "#68246d"],
    ["BENCHMARK EQUITY", "—", "Available after Day 1 closes", "#176c9a"],
    ["STUDENT RETURN", "—", "Return from initial equity", "#68246d"],
    ["BENCHMARK RETURN", "—", "Return from initial equity", "#176c9a"]
  ];
  cards.forEach(([label, value, detail, colour], index) => {
    const x = 48 + index * 382;
    context.fillStyle = "#ffffff";
    context.fillRect(x, 216, 358, 132);
    context.fillStyle = colour;
    context.fillRect(x, 216, 358, 5);
    context.font = "700 14px Inter, system-ui, sans-serif";
    context.fillText(label, x + 20, 248);
    context.fillStyle = "#20242a";
    context.font = "700 29px Inter, system-ui, sans-serif";
    context.fillText(value, x + 20, 287, 318);
    context.fillStyle = "#68717b";
    context.font = "15px Inter, system-ui, sans-serif";
    context.fillText(detail, x + 20, 322, 318);
  });

  context.fillStyle = "#ffffff";
  context.fillRect(48, 370, 740, 330);
  context.fillRect(812, 370, 740, 330);
  drawReportTitle(context, "Portfolio equity", 68, 408);
  drawReportTitle(context, "Daily profit and loss", 832, 408);
  context.font = "15px Inter, system-ui, sans-serif";
  context.fillStyle = "#68246d";
  context.fillText("● Student", 68, 435);
  context.fillText("● Student", 832, 435);
  context.fillStyle = "#176c9a";
  context.fillText("– – Benchmark", 178, 435);
  context.fillText("● Benchmark", 942, 435);
  drawEquityPlot(context, { x: 58, y: 445, width: 718, height: 235 }, equitySeries(), benchmarkSeries());
  drawDailyPnlPlot(context, { x: 822, y: 445, width: 718, height: 235 }, dailyPnlSeries(),
    benchmarkSummaries.map((summary) => ({ day: summary.day, value: summary.dailyPnl })));

  const comparisons = studentMetrics ? [
    ["EXECUTED ORDERS", integer(studentMetrics.orders), integer(benchmarkMetrics.orders), studentMetrics.orders, benchmarkMetrics.orders],
    ["TRANSACTION FEES", money(studentMetrics.fees), money(benchmarkMetrics.fees), studentMetrics.fees, benchmarkMetrics.fees],
    ["CASH INTEREST", signedMoney(studentMetrics.interest), signedMoney(benchmarkMetrics.interest), studentMetrics.interest, benchmarkMetrics.interest],
    ["MAX DRAWDOWN", percent(-studentMetrics.maxDrawdown), percent(-benchmarkMetrics.maxDrawdown), studentMetrics.maxDrawdown, benchmarkMetrics.maxDrawdown]
  ] : [
    ["EXECUTED ORDERS", "—", "—", 0, 0],
    ["TRANSACTION FEES", "—", "—", 0, 0],
    ["CASH INTEREST", "—", "—", 0, 0],
    ["MAX DRAWDOWN", "—", "—", 0, 0]
  ];
  comparisons.forEach(([label, student, benchmark, studentValue, benchmarkValue], index) => {
    const x = 48 + index * 382;
    const scale = Math.max(Math.abs(studentValue), Math.abs(benchmarkValue));
    context.fillStyle = "#ffffff";
    context.fillRect(x, 722, 358, 174);
    context.font = "700 14px Inter, system-ui, sans-serif";
    context.fillStyle = "#68717b";
    context.fillText(label, x + 20, 751);
    [[student, studentValue, "Student", "#68246d"], [benchmark, benchmarkValue, "Benchmark", "#176c9a"]]
      .forEach(([value, raw, name, colour], row) => {
        const y = 781 + row * 53;
        context.fillStyle = colour;
        context.font = "600 14px Inter, system-ui, sans-serif";
        context.fillText(name, x + 20, y);
        context.textAlign = "right";
        context.font = "700 18px Inter, system-ui, sans-serif";
        context.fillText(value, x + 338, y, 190);
        context.textAlign = "left";
        context.fillStyle = "#edf0f3";
        context.fillRect(x + 20, y + 11, 318, 7);
        context.fillStyle = colour;
        context.fillRect(x + 20, y + 11, scale ? 318 * Math.abs(raw) / scale : 0, 7);
      });
  });

  context.fillStyle = "#68717b";
  context.font = "14px Inter, system-ui, sans-serif";
  context.fillText(studentMetrics
    ? `Positive days: student ${studentMetrics.positiveDays}/${closedDays} · benchmark ${benchmarkMetrics.positiveDays}/${closedDays}.`
    : "Comparison metrics are available after Day 1 closes.", 48, 924);
  context.fillText("Charts show the live student day as a hollow marker / lighter bar; benchmark and cards show closed days. Bars compare absolute magnitudes.", 48, 948);
  context.fillText("Orders include liquidations and count each strategy package once. Orders and fees follow execution day; margin calls may affect the prior close.", 48, 972);
  context.fillText("Drawdown uses initial and closed-day equity peaks. Returns include fees and cash interest. Fictional prices; educational simulation.", 48, 996);

  const safeId = state.studentId.replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "") || "student";
  const filename = `${MODULE_FILENAME}_${sessionMode === "practice" ? "practice_" : ""}performance_${safeId}_${state.seed.toString(16).padStart(8, "0")}.png`;
  canvas.toBlob((blob) => {
    if (!blob) return showToast("The performance report could not be generated.");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    URL.revokeObjectURL(link.href);
    showToast("Performance report downloaded.");
  }, "image/png");
}

function selectedSide() {
  return document.querySelector('input[name="orderSide"]:checked').value;
}

function selectedInstrument() {
  const ticker = $("orderCompany").value;
  const type = $("instrumentType").value;
  const strike = type === "SHARE" ? null : Number($("strikeSelect").value);
  const price = type === "SHARE" ? companyPrice(ticker) : optionQuote(ticker, type, strike).price;
  return { ticker, type, strike, price, multiplier: multiplierFor(type) };
}

function renderTicket() {
  const instrument = selectedInstrument();
  const side = selectedSide();
  const quantity = Number($("quantityInput").value);
  const validQuantity = Number.isSafeInteger(quantity) && quantity > 0 ? quantity : 0;
  const key = positionKey(instrument.ticker, instrument.type, instrument.strike);
  const holding = state.positions[key]?.quantity ?? 0;
  const gross = validQuantity * instrument.price * instrument.multiplier;
  const fee = feeFor(instrument.type, validQuantity);
  const orderType = $("orderType").value;
  $("triggerPriceField").hidden = orderType === "MARKET";
  $("strikeField").hidden = instrument.type === "SHARE";
  $("quantityUnit").textContent = instrument.type === "SHARE" ? "shares" : "contracts";
  $("holdingHint").textContent = `Current holding: ${integer(holding)} ${instrument.type === "SHARE" ? "shares" : "contracts"}${holding < 0 ? " (short)" : ""}`;
  $("estimatePrice").textContent = money(instrument.price);
  $("estimateMultiplier").textContent = `${instrument.multiplier}×`;
  $("estimateGross").textContent = money(gross);
  $("estimateFee").textContent = money(fee);
  $("estimateTotalLabel").textContent = side === "BUY" ? "Estimated cash required" : "Estimated cash proceeds";
  $("estimateTotal").textContent = money(side === "BUY" ? gross + fee : gross - fee);
  const addedShort = side === "SELL" ? Math.max(0, validQuantity - Math.max(0, holding)) : 0;
  $("projectedMargin").hidden = addedShort === 0;
  if (addedShort) {
    const projectedExposure = shortExposure() + addedShort * instrument.price * instrument.multiplier;
    $("projectedMargin").textContent = `After this order: initial margin ${money(projectedExposure * SETTINGS.initialShortMargin)}; equity after fee ${money(portfolioEquity() - fee)}.`;
  }
  $("executeOrderButton").textContent = orderType === "MARKET"
    ? `${side === "BUY" ? "Buy" : "Sell"} ${instrument.type === "SHARE" ? "shares" : `${instrument.type.toLowerCase()} contracts`}`
    : `Place ${orderType === "LIMIT" ? "limit" : "stop-loss"} order`;
  $("executeOrderButton").disabled = state.completed;
  $("orderStatus").textContent = state.completed ? "Market closed" : "Market open";
}

function drawStrategyPayoff(ticker, legs, premium, quantity, isCustom = false, snapshot = null) {
  const chart = $("strategyPayoff");
  const legend = $("strategyPayoffLegend");
  const pricingNote = $("strategyPayoffPricingNote");
  const width = Math.max(280, chart.clientWidth || 500);
  chart.setAttribute("viewBox", `0 0 ${width} ${width}`);
  if (!legs.length) {
    chart.innerHTML = `<text x="${width / 2}" y="${width / 2}" text-anchor="middle">Add a leg to see its payoff.</text>`;
    legend.innerHTML = "";
    pricingNote.hidden = true;
    return;
  }
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    chart.innerHTML = `<text x="${width / 2}" y="${width / 2}" text-anchor="middle">Enter a positive whole-number quantity.</text>`;
    legend.innerHTML = "";
    pricingNote.hidden = true;
    return;
  }
  const strikes = legs.filter((leg) => leg.type !== "SHARE").map((leg) => leg.strike);
  const spot = snapshot?.spot ?? companyPrice(ticker);
  const maximumStrike = strikes.length ? Math.max(...strikes) : spot;
  const anchor = Math.max(maximumStrike, spot);
  const scale = legs.some((leg) => leg.type === "SHARE")
    ? Math.max(SETTINGS.optionMultiplier, legs.reduce((sum, leg) => sum + Math.abs(leg.ratio) * multiplierFor(leg.type), 0))
    : SETTINGS.optionMultiplier;
  const maximumPrice = Math.max(anchor * 1.5, maximumStrike + Math.abs(premium) / scale * 1.2);
  const prices = [...new Set([0, ...strikes, maximumPrice])].sort((a, b) => a - b);
  const legPremiums = legs.map((leg) => leg.ratio * strategyLegPrice(ticker, leg, snapshot) * multiplierFor(leg.type));
  const legValues = legs.map((leg, index) => prices.map((price) =>
    quantity * (strategyExpiryValue([leg], price) - legPremiums[index])
      - feeFor(leg.type, Math.abs(leg.ratio) * quantity)));
  const cost = quantity * premium + strategyFee(legs, quantity);
  const values = prices.map((price) => quantity * strategyExpiryValue(legs, price) - cost);
  const low = Math.min(0, ...values, ...legValues.flat());
  const high = Math.max(0, ...values, ...legValues.flat());
  const padding = Math.max(1, (high - low) * 0.1);
  const minimum = low - padding;
  const maximum = high + padding;
  const right = width - 24;
  const bottom = width - 45;
  const x = (price) => 100 + price / maximumPrice * (right - 100);
  const y = (value) => 20 + (maximum - value) / (maximum - minimum) * (bottom - 20);
  const line = (series) => prices.map((price, index) => `${x(price).toFixed(2)},${y(series[index]).toFixed(2)}`).join(" ");
  legend.innerHTML = `<li><span class="payoff-key payoff-key-net"></span>Net strategy</li>` + legs.map((leg, index) =>
    `<li><span class="payoff-key payoff-key-${index % 6}"></span>${escapeHtml(strategyLegDescription([{ ...leg, ratio: leg.ratio * quantity }]))}</li>`).join("");
  const floored = !isCustom && Math.abs(premium - legPremiums.reduce((sum, value) => sum + value, 0)) >= 0.00000001;
  pricingNote.hidden = !floored && !(isCustom && premium < 0);
  pricingNote.textContent = floored
    ? "The package price is floored at zero, so the net can differ from the sum of the individual legs."
    : "A negative package value represents a net credit before fees.";
  chart.innerHTML = `
    <line class="payoff-zero" x1="100" y1="${y(0)}" x2="${right}" y2="${y(0)}"/>
    ${legValues.map((series, index) => `<polyline class="payoff-leg payoff-leg-${index % 6}" points="${line(series)}"/>`).join("")}
    <polyline class="payoff-line" points="${line(values)}"/>
    <text x="90" y="25" text-anchor="end">${escapeHtml(money(maximum))}</text>
    <text x="90" y="${y(0)}" text-anchor="end" dominant-baseline="middle">£0</text>
    <text x="90" y="${bottom}" text-anchor="end">${escapeHtml(money(minimum))}</text>
    <text x="100" y="${width - 18}">£0</text>
    <text x="${right}" y="${width - 18}" text-anchor="end">${escapeHtml(money(maximumPrice))}</text>`;
}

function newStrategyDraft(ticker) {
  return { ticker, name: "", legs: [], quantity: "1", reason: "", orderType: "MARKET", triggerPrice: "",
    active: false, snapshot: null };
}

function currentStrategyTicket() {
  state.strategyDraft ??= newStrategyDraft(state.selectedTicker);
  return closingStrategyTicket ?? state.strategyDraft;
}

function strategySnapshot(ticker) {
  return { ticker, spot: companyPrice(ticker), dayIndex: state.dayIndex, capturedAt: Date.now() };
}

function populateStrategyStrike(ticker, legs, spot) {
  const select = $("strategyLegStrike");
  const listed = strikesFor(ticker);
  const existing = [...new Set(legs.filter((leg) => leg.type !== "SHARE").map((leg) => leg.strike))]
    .filter((strike) => !listed.includes(strike)).sort((a, b) => a - b);
  const signature = JSON.stringify([ticker, existing]);
  if (select.dataset.signature !== signature) {
    const previous = select.dataset.ticker === ticker && select.selectedIndex > 0 ? select.value : null;
    select.innerHTML = '<option></option>'
      + listed.map((strike) => `<option value="${strike}">${money(strike)} · listed</option>`).join("")
      + existing.map((strike) => `<option value="${strike}">${money(strike)} · existing leg</option>`).join("");
    if (previous !== null && [...select.options].some((option, index) => index > 0 && option.value === previous)) {
      select.value = previous;
    } else {
      select.selectedIndex = 0;
    }
    select.dataset.signature = signature;
    select.dataset.ticker = ticker;
  }
  const reference = select.options[0];
  const selected = reference.selected;
  reference.value = String(spot);
  reference.textContent = `Reference · ${money(spot)}`;
  if (selected) select.selectedIndex = 0;
}

function setTicketValue(id, value) {
  if ($(id).value !== value) $(id).value = value;
}

function renderStrategyTicket() {
  if (closingStrategyKey && !state.strategyPositions[closingStrategyKey]) {
    closingStrategyKey = null;
    closingStrategyTicket = null;
  }
  const ticket = currentStrategyTicket();
  const position = closingStrategyKey ? state.strategyPositions[closingStrategyKey] : null;
  const active = !position && Boolean(ticket.active);
  const snapshot = active ? ticket.snapshot : null;
  $("strategyBuildToggle").hidden = Boolean(position);
  $("strategyBuildToggle").disabled = state.completed;
  $("strategyBuildToggle").textContent = active ? "Pause building" : "Build a strategy";
  $("strategyBuildToggle").setAttribute("aria-pressed", String(active));
  $("strategyLayout").hidden = !active && !position;
  if (!active && !position) return;
  const ticker = ticket.ticker;
  const legs = position?.legs ?? ticket.legs;
  const quantity = Number(ticket.quantity);
  const validQuantity = Number.isSafeInteger(quantity) && quantity > 0 ? quantity : 0;
  const side = position ? "SELL" : "BUY";
  const orderType = ticket.orderType;
  setTicketValue("strategyCompany", ticker);
  $("strategyCompany").disabled = Boolean(position) || legs.length > 0;
  setTicketValue("strategyName", ticket.name);
  $("strategyName").disabled = Boolean(position);
  $("strategySide").value = side;
  setTicketValue("strategyQuantity", ticket.quantity);
  setTicketValue("strategyOrderType", orderType);
  $("strategyOrderType").querySelector('option[value="STOP"]').disabled = !position;
  setTicketValue("strategyTriggerPrice", ticket.triggerPrice);
  setTicketValue("strategyReason", ticket.reason);
  $("strategyTriggerPriceField").hidden = orderType === "MARKET";
  populateStrategyStrike(ticker, legs, snapshot?.spot ?? companyPrice(ticker));
  $("strategySnapshot").hidden = !snapshot;
  if (snapshot) {
    const strike = Number($("strategyLegStrike").value);
    const call = strategyLegPrice(ticker, { type: "CALL", strike }, snapshot);
    const put = strategyLegPrice(ticker, { type: "PUT", strike }, snapshot);
    $("strategySnapshotDetails").textContent = `${ticker} share: ${money(snapshot.spot)} · Day ${snapshot.dayIndex + 1} · ${new Date(snapshot.capturedAt).toLocaleString("en-GB")}`;
    $("strategySnapshotOptions").textContent = `At strike ${money(strike)}: call ${money(call)}, put ${money(put)} per share (100 shares per contract).`;
  }
  $("strategyLegStrikeField").hidden = $("strategyLegType").value === "SHARE";
  $("strategyLegStrikeHelp").hidden = $("strategyLegType").value === "SHARE";
  for (const id of ["strategyLegType", "strategyLegSide", "strategyLegStrike", "strategyLegQuantity", "addStrategyLegButton"]) {
    $(id).disabled = Boolean(position);
  }
  const list = $("strategyLegList");
  const listSignature = JSON.stringify([legs, Boolean(position), snapshot]);
  if (list.dataset.signature !== listSignature) {
    list.dataset.signature = listSignature;
    list.innerHTML = legs.length ? legs.map((leg, index) => `<div class="strategy-leg-row">
      <span>${escapeHtml(strategyLegDescription([leg]))}${snapshot ? ` · reference ${escapeHtml(money(strategyLegPrice(ticker, leg, snapshot)))} ${leg.type === "SHARE" ? "per share" : "per underlying share"}` : ""}</span>
      ${position ? "" : `<button type="button" class="remove-strategy-leg" data-index="${index}" aria-label="Remove leg ${index + 1}">Remove</button>`}
    </div>`).join("") : '<p class="field-help">No legs added yet.</p>';
  }
  $("strategyBuilderStatus").textContent = position
    ? `Closing ${strategyPositionName(position)}. Each unit closes all legs together.`
    : legs.length ? `${legs.length} ${legs.length === 1 ? "leg" : "legs"} added. Remove all legs to change company.`
      : "Add one or more legs to build your strategy.";
  $("strategyNewButton").hidden = !position;
  $("strategyNewButton").parentElement.classList.toggle("single", !position);
  const isCustom = !position || position.type === "CUSTOM";
  const price = legs.length ? (isCustom ? customStrategyPrice(ticker, legs, snapshot) : strategyUnitPrice(ticker, legs)) : 0;
  const fee = strategyFee(legs, validQuantity);
  $("strategyPriceLabel").textContent = snapshot ? "Reference package price per unit" : "Package price per unit";
  $("strategyPrice").textContent = money(price);
  $("strategyFee").textContent = money(fee);
  const cashChange = side === "BUY" ? -price * validQuantity - fee : price * validQuantity - fee;
  $("strategyTotalLabel").textContent = cashChange < 0 ? "Estimated cash required" : "Estimated cash received";
  $("strategyTotal").textContent = money(Math.abs(cashChange));
  $("executeStrategyButton").textContent = orderType === "MARKET"
    ? (position ? "Close strategy" : "Execute strategy")
    : `Place ${orderType === "LIMIT" ? "limit" : "stop-loss"} order`;
  $("executeStrategyButton").disabled = state.completed;
  drawStrategyPayoff(ticker, legs, price, quantity, isCustom, snapshot);
}

function render() {
  const focused = document.activeElement;
  const focusClass = ["company-card", "chain-trade", "close-position", "close-strategy"]
    .find((name) => focused?.classList.contains(name));
  const focusData = focusClass ? { ...focused.dataset } : null;
  renderMetrics();
  renderCompanyGrid();
  renderSelectedInstrument();
  renderPortfolio();
  renderPerformance();
  renderActivity();
  renderConditionalOrders();
  renderTicket();
  renderStrategyTicket();
  if (focusClass && !focused.isConnected) {
    const replacement = [...document.getElementsByClassName(focusClass)].find((element) =>
      Object.entries(focusData).every(([key, value]) => element.dataset[key] === value));
    replacement?.focus({ preventScroll: true });
  }
}

function selectCompany(ticker) {
  if (!COMPANY_MAP[ticker]) return;
  state.selectedTicker = ticker;
  if (!closingStrategyKey && state.strategyDraft && !state.strategyDraft.legs.length) {
    state.strategyDraft.ticker = ticker;
    if (state.strategyDraft.active && state.strategyDraft.snapshot?.ticker !== ticker) {
      state.strategyDraft.snapshot = strategySnapshot(ticker);
    }
  }
  $("orderCompany").value = ticker;
  populateStrikeSelect();
  saveState();
  render();
}

function chooseInstrument(ticker, type, strike = null, scroll = true) {
  state.selectedTicker = ticker;
  $("orderCompany").value = ticker;
  $("instrumentType").value = type;
  populateStrikeSelect(strike);
  saveState();
  render();
  if (scroll) $("orderTitle").scrollIntoView({ behavior: "smooth", block: "center" });
}

function transact({ ticker, type, strike = null, side, quantity, reason, system = false,
  orderType = "MARKET", triggerPrice = null, conditionalOrderId = null }) {
  if (state.completed) return { ok: false, message: "The simulation is complete." };
  if (!COMPANY_MAP[ticker] || !["SHARE", "CALL", "PUT"].includes(type) || !["BUY", "SELL"].includes(side)
      || (type !== "SHARE" && !strikesFor(ticker).includes(Number(strike)))) {
    return { ok: false, message: "Select a valid instrument and company." };
  }
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return { ok: false, message: "Enter a positive whole-number quantity." };
  if (!reason.trim()) return { ok: false, message: "Please provide a brief justification." };
  const key = positionKey(ticker, type, strike);
  const position = state.positions[key];
  const oldQuantity = position?.quantity ?? 0;
  const newQuantity = oldQuantity + (side === "BUY" ? quantity : -quantity);
  if (!Number.isSafeInteger(newQuantity)) return { ok: false, message: "The resulting position is too large." };
  const price = type === "SHARE" ? companyPrice(ticker) : optionQuote(ticker, type, strike).price;
  const multiplier = multiplierFor(type);
  const grossValue = price * quantity * multiplier;
  const fee = feeFor(type, quantity);

  if (!system && side === "BUY" && (oldQuantity >= 0 || newQuantity > 0)
      && grossValue + fee > state.cash + 1e-8) {
    return { ok: false, message: "Insufficient cash for this purchase, including fees." };
  }
  const oldShort = Math.max(0, -oldQuantity);
  const newShort = Math.max(0, -newQuantity);
  if (!system && newShort > oldShort) {
    const projectedExposure = shortExposure() + (newShort - oldShort) * price * multiplier;
    if (portfolioEquity() - fee + 1e-8 < SETTINGS.initialShortMargin * projectedExposure) {
      return { ok: false, message: "Insufficient equity for the 50% initial short margin, including fees." };
    }
  }

  const closesExisting = oldQuantity !== 0 && Math.sign(oldQuantity) !== (side === "BUY" ? 1 : -1);
  const closedQuantity = closesExisting ? Math.min(Math.abs(oldQuantity), quantity) : 0;
  if (closedQuantity) {
    state.realisedPnl += closedQuantity * (price - position.averageCost) * Math.sign(oldQuantity) * multiplier
      - fee * closedQuantity / quantity;
  }
  state.cash += (side === "BUY" ? -grossValue : grossValue) - fee;
  if (newQuantity === 0) {
    delete state.positions[key];
  } else {
    const openedQuantity = quantity - closedQuantity;
    const averageCost = oldQuantity === 0 || Math.sign(newQuantity) !== Math.sign(oldQuantity)
      ? price
      : (Math.abs(oldQuantity) * position.averageCost + openedQuantity * price)
        / (Math.abs(oldQuantity) + openedQuantity);
    state.positions[key] = {
      ticker, type, strike: type === "SHARE" ? null : Number(strike),
      quantity: newQuantity, averageCost
    };
  }

  state.totalFees += fee;
  const instrument = type === "SHARE" ? "Shares" : `${type === "CALL" ? "Call" : "Put"} K ${Number(strike).toFixed(2)}`;
  state.orders.push({
    sequence: state.orders.length + 1,
    day: state.dayIndex + 1,
    tradeDate: localDate(),
    ticker,
    instrument,
    type,
    strike: type === "SHARE" ? "" : Number(strike),
    side,
    quantity,
    price: round(price),
    multiplier,
    grossValue: round(grossValue),
    fee: round(fee),
    cashAfter: round(state.cash),
    orderType: system ? "AUTOMATIC" : orderType,
    triggerPrice: triggerPrice ?? "",
    conditionalOrderId: conditionalOrderId ?? "",
    reason: reason.trim(),
    system
  });
  return { ok: true, price, grossValue, fee };
}

function transactCustomStrategy({ ticker, name, legs, strategyId, side, quantity, reason, system = false,
  orderType = "MARKET", triggerPrice = null, conditionalOrderId = null }) {
  if (state.completed) return { ok: false, message: "The simulation is complete." };
  if (!COMPANY_MAP[ticker] || !["BUY", "SELL"].includes(side)
      || typeof strategyId !== "string" || !new RegExp(`^${ticker}\\|CUSTOM\\|[1-9][0-9]*$`).test(strategyId)) {
    return { ok: false, message: "Select a valid strategy and company." };
  }
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return { ok: false, message: "Enter a positive whole-number quantity." };
  if (typeof reason !== "string" || !reason.trim()) return { ok: false, message: "Please provide a brief justification." };
  const position = state.strategyPositions[strategyId];
  if (side === "SELL" && (!position || position.type !== "CUSTOM" || quantity > position.quantity)) {
    return { ok: false, message: "You cannot close more than the current strategy holding." };
  }
  if (side === "BUY" && position) return { ok: false, message: "This strategy identifier is already in use." };
  const selectedLegs = position?.legs ?? legs;
  const selectedName = position?.name ?? name;
  if (typeof selectedName !== "string" || !selectedName.trim() || selectedName.length > 80
      || !validStrategyLegs(ticker, selectedLegs, quantity)) {
    return { ok: false, message: "Enter a strategy name and at least one valid leg." };
  }
  const price = customStrategyPrice(ticker, selectedLegs);
  const grossValue = price * quantity;
  const fee = strategyFee(selectedLegs, quantity);
  const addedShort = quantity * selectedLegs.reduce((sum, leg) => sum + Math.max(0, -leg.ratio)
    * strategyLegPrice(ticker, leg) * multiplierFor(leg.type), 0);
  if (![price, grossValue, fee, addedShort].every(Number.isFinite)) {
    return { ok: false, message: "The strategy is too large to price." };
  }
  if (side === "BUY" && !system) {
    if (grossValue + fee > Math.max(0, state.cash) + 1e-8) return { ok: false, message: "Insufficient cash for this order, including fees." };
    if (addedShort > 0 && portfolioEquity() - fee + 1e-8 < SETTINGS.initialShortMargin * (shortExposure() + addedShort)) {
      return { ok: false, message: "Insufficient equity for the 50% initial short margin, including fees." };
    }
  }
  if (side === "BUY") {
    state.cash -= grossValue + fee;
    state.strategyPositions[strategyId] = {
      ticker, type: "CUSTOM", name: selectedName.trim(), legs: selectedLegs.map((leg) => ({ ...leg })),
      quantity, averageCost: price
    };
  } else {
    state.cash += grossValue - fee;
    state.realisedPnl += quantity * (price - position.averageCost) - fee;
    position.quantity -= quantity;
    if (position.quantity === 0) delete state.strategyPositions[strategyId];
  }
  state.totalFees += fee;
  state.orders.push({
    sequence: state.orders.length + 1, day: state.dayIndex + 1, tradeDate: localDate(), ticker,
    instrument: `${selectedName.trim()} (${strategyLegDescription(selectedLegs)} per unit)`,
    type: "CUSTOM", strike: "", side, quantity, price: round(price), multiplier: 1,
    grossValue: round(grossValue), fee: round(fee), cashAfter: round(state.cash),
    orderType: system ? "AUTOMATIC" : orderType, triggerPrice: triggerPrice ?? "",
    conditionalOrderId: conditionalOrderId ?? "", reason: reason.trim(), system
  });
  return { ok: true, price, grossValue, fee };
}

function transactStrategy(order) {
  if (order.type === "CUSTOM") return transactCustomStrategy(order);
  const { ticker, type, side, quantity, reason, system = false,
    orderType = "MARKET", triggerPrice = null, conditionalOrderId = null } = order;
  if (state.completed) return { ok: false, message: "The simulation is complete." };
  if (!COMPANY_MAP[ticker] || !Object.hasOwn(STRATEGY_NAMES, type) || !["BUY", "SELL"].includes(side)) {
    return { ok: false, message: "Select a valid strategy and company." };
  }
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return { ok: false, message: "Enter a positive whole-number quantity." };
  if (!reason.trim()) return { ok: false, message: "Please provide a brief justification." };
  const key = strategyKey(ticker, type);
  const position = state.strategyPositions[key];
  if (side === "SELL" && (!position || quantity > position.quantity)) return { ok: false, message: "You cannot close more than the current holding." };
  const legs = position?.legs ?? strategyLegs(ticker, type);
  const price = strategyUnitPrice(ticker, legs);
  const grossValue = price * quantity;
  const fee = strategyFee(legs, quantity);
  if (side === "BUY" && grossValue + fee > state.cash + 1e-8) return { ok: false, message: "Insufficient cash for this order, including fees." };

  if (side === "BUY") {
    state.cash -= grossValue + fee;
    const oldQuantity = position?.quantity ?? 0;
    const oldAverage = position?.averageCost ?? 0;
    state.strategyPositions[key] = {
      ticker, type, legs, quantity: oldQuantity + quantity,
      averageCost: (oldQuantity * oldAverage + quantity * price) / (oldQuantity + quantity)
    };
  } else {
    state.cash += grossValue - fee;
    state.realisedPnl += quantity * (price - position.averageCost) - fee;
    position.quantity -= quantity;
    if (position.quantity === 0) delete state.strategyPositions[key];
  }
  state.totalFees += fee;
  state.orders.push({
    sequence: state.orders.length + 1,
    day: state.dayIndex + 1,
    tradeDate: localDate(),
    ticker,
    instrument: `${STRATEGY_NAMES[type]} (${strategyLegDescription(legs)} per unit)`,
    type,
    strike: "",
    side,
    quantity,
    price: round(price),
    multiplier: 1,
    grossValue: round(grossValue),
    fee: round(fee),
    cashAfter: round(state.cash),
    orderType: system ? "AUTOMATIC" : orderType,
    triggerPrice: triggerPrice ?? "",
    conditionalOrderId: conditionalOrderId ?? "",
    reason: reason.trim(),
    system
  });
  return { ok: true, price, grossValue, fee };
}

function stopPositionError(order) {
  const quantity = order.kind === "STRATEGY"
    ? (state.strategyPositions[order.type === "CUSTOM" ? order.strategyId : strategyKey(order.ticker, order.type)]?.quantity ?? 0)
    : (state.positions[positionKey(order.ticker, order.type, order.strike)]?.quantity ?? 0);
  if ((order.side === "SELL" && quantity >= order.quantity)
      || (order.kind === "INSTRUMENT" && order.side === "BUY" && quantity <= -order.quantity)) return "";
  return "Stop loss must only reduce an existing position of sufficient size.";
}

function conditionalPrice(order) {
  if (order.kind === "STRATEGY") {
    if (order.type === "CUSTOM") {
      const position = state.strategyPositions[order.strategyId];
      return customStrategyPrice(order.ticker, position?.legs ?? order.legs);
    }
    const position = state.strategyPositions[strategyKey(order.ticker, order.type)];
    return strategyUnitPrice(order.ticker, position?.legs ?? strategyLegs(order.ticker, order.type));
  }
  return order.type === "SHARE" ? companyPrice(order.ticker)
    : optionQuote(order.ticker, order.type, order.strike).price;
}

function processConditionalOrder(order) {
  const price = conditionalPrice(order);
  const triggered = order.orderType === "LIMIT"
    ? (order.side === "BUY" ? price <= order.triggerPrice : price >= order.triggerPrice)
    : (order.side === "BUY" ? price >= order.triggerPrice : price <= order.triggerPrice);
  if (!triggered) return { changed: false, marginCall: false };
  const error = order.orderType === "STOP" ? stopPositionError(order) : "";
  const result = error ? { ok: false, message: error }
    : (order.kind === "STRATEGY" ? transactStrategy : transact)({
      ...order, conditionalOrderId: order.id
    });
  if (!result.ok) {
    order.status = "REJECTED";
    order.message = result.message;
    return { changed: true, marginCall: false };
  }
  order.status = "FILLED";
  order.message = `Executed at ${money(result.price)}.`;
  return { changed: true, marginCall: enforceMaintenanceMargin() };
}

function processConditionalOrders() {
  let changed = 0;
  let marginCall = false;
  for (const order of state.conditionalOrders) {
    if (order.status !== "PENDING") continue;
    const result = processConditionalOrder(order);
    if (result.changed) changed += 1;
    if (result.marginCall) marginCall = true;
  }
  return { changed, marginCall };
}

function placeConditionalOrder(order, rawTrigger) {
  if (state.completed) return { ok: false, message: "The simulation is complete." };
  if (!["INSTRUMENT", "STRATEGY"].includes(order.kind) || !COMPANY_MAP[order.ticker]
      || !["BUY", "SELL"].includes(order.side) || !["LIMIT", "STOP"].includes(order.orderType)
      || (order.kind === "STRATEGY" && order.type !== "CUSTOM" && !Object.hasOwn(STRATEGY_NAMES, order.type))
      || (order.kind === "STRATEGY" && order.type === "CUSTOM"
        && (typeof order.strategyId !== "string"
          || !new RegExp(`^${order.ticker}\\|CUSTOM\\|[1-9][0-9]*$`).test(order.strategyId)
          || typeof order.name !== "string" || !order.name.trim() || order.name.length > 80
          || !validStrategyLegs(order.ticker, order.legs, order.quantity)))
      || (order.kind === "INSTRUMENT" && (!["SHARE", "CALL", "PUT"].includes(order.type)
        || (order.type !== "SHARE" && !strikesFor(order.ticker).includes(Number(order.strike)))))) {
    return { ok: false, message: "Select a valid instrument, side and order type." };
  }
  if (!Number.isSafeInteger(order.quantity) || order.quantity <= 0) return { ok: false, message: "Enter a positive whole-number quantity." };
  if (!order.reason.trim()) return { ok: false, message: "Please provide a brief justification." };
  const triggerPrice = Number(rawTrigger);
  if (String(rawTrigger).trim() === "" || !Number.isFinite(triggerPrice)
      || (triggerPrice < 0 && !(order.kind === "STRATEGY" && order.type === "CUSTOM"))) {
    return { ok: false, message: "Enter a valid limit or stop price." };
  }
  if (order.orderType === "STOP") {
    const error = stopPositionError(order);
    if (error) return { ok: false, message: error };
  }
  const savedOrder = {
    ...order, triggerPrice, reason: order.reason.trim(), id: state.conditionalOrders.length + 1,
    day: state.dayIndex + 1, status: "PENDING", message: ""
  };
  state.conditionalOrders.push(savedOrder);
  const result = processConditionalOrder(savedOrder);
  return { ok: true, order: savedOrder, marginCall: result.marginCall };
}

function conditionalOrderMessage(order) {
  if (order.status === "FILLED") return `Order filled. ${order.message}`;
  if (order.status === "REJECTED") return `Order rejected: ${order.message}`;
  return "Day order placed. It will expire at the end of this trading day.";
}

function submitStrategyOrder() {
  const ticket = currentStrategyTicket();
  const position = closingStrategyKey ? state.strategyPositions[closingStrategyKey] : null;
  if (!position && !ticket.active) return showToast("Start building a strategy before placing an order.");
  const side = position ? "SELL" : "BUY";
  const quantity = Number(ticket.quantity);
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return showToast("Enter a positive whole-number quantity.");
  if (!position && (!ticket.name.trim() || !validStrategyLegs(ticket.ticker, ticket.legs, quantity))) {
    return showToast("Enter a strategy name and add at least one valid leg.");
  }
  const strategyId = position ? closingStrategyKey : `${ticket.ticker}|CUSTOM|${state.nextStrategyId}`;
  const order = {
    ticker: ticket.ticker,
    type: position?.type ?? "CUSTOM",
    strategyId,
    name: position?.name ?? ticket.name.trim(),
    legs: (position?.legs ?? ticket.legs).map((leg) => ({ ...leg })),
    side,
    quantity,
    reason: ticket.reason
  };
  const orderType = ticket.orderType;
  const result = orderType === "MARKET" ? transactStrategy(order)
    : placeConditionalOrder({ ...order, kind: "STRATEGY", orderType }, ticket.triggerPrice);
  if (!result.ok) return showToast(result.message);
  const marginCall = orderType === "MARKET" ? enforceMaintenanceMargin() : result.marginCall;
  if (orderType !== "MARKET" && result.order.status === "REJECTED") {
    saveState();
    render();
    return showToast(conditionalOrderMessage(result.order));
  }
  if (!position) state.nextStrategyId += 1;
  if (!position) state.strategyDraft = newStrategyDraft(state.selectedTicker);
  closingStrategyKey = null;
  closingStrategyTicket = null;
  saveState();
  render();
  if (marginCall) $("marginDialog").showModal();
  else showToast(orderType === "MARKET"
    ? `Strategy ${side === "BUY" ? "opened" : "closed"} at ${money(result.price)} per unit.`
    : conditionalOrderMessage(result.order));
}

function submitOrder() {
  const instrument = selectedInstrument();
  const side = selectedSide();
  const quantity = Number($("quantityInput").value);
  const order = {
    ticker: instrument.ticker, type: instrument.type, strike: instrument.strike,
    side, quantity, reason: $("reasonInput").value
  };
  const orderType = $("orderType").value;
  const result = orderType === "MARKET" ? transact(order)
    : placeConditionalOrder({ ...order, kind: "INSTRUMENT", orderType }, $("triggerPrice").value);
  if (!result.ok) return showToast(result.message);
  const marginCall = orderType === "MARKET" ? enforceMaintenanceMargin() : result.marginCall;
  $("quantityInput").value = "";
  $("reasonInput").value = "";
  $("characterCount").textContent = "0 / 280";
  saveState();
  render();
  if (marginCall) $("marginDialog").showModal();
  else showToast(orderType === "MARKET"
    ? `${side === "BUY" ? "Purchase" : "Sale"} executed at ${money(result.price)}.`
    : conditionalOrderMessage(result.order));
}

function prepareClose(key) {
  const position = state.positions[key];
  if (!position) return;
  chooseInstrument(position.ticker, position.type, position.strike, true);
  document.querySelector(`input[name="orderSide"][value="${position.quantity < 0 ? "BUY" : "SELL"}"]`).checked = true;
  $("quantityInput").value = String(Math.abs(position.quantity));
  $("reasonInput").focus();
  renderTicket();
}

function prepareStrategyClose(key) {
  const position = state.strategyPositions[key];
  if (!position) return;
  state.selectedTicker = position.ticker;
  $("orderCompany").value = position.ticker;
  populateStrikeSelect();
  closingStrategyKey = key;
  closingStrategyTicket = {
    ticker: position.ticker, name: strategyPositionName(position), legs: position.legs,
    quantity: String(position.quantity), reason: "", orderType: "MARKET", triggerPrice: ""
  };
  saveState();
  render();
  $("strategyTitle").scrollIntoView({ behavior: "smooth", block: "start" });
  $("strategyReason").focus();
}

function liquidateAll(reason = "Automatic Day 20 portfolio liquidation.") {
  for (const position of [...Object.values(state.positions)]) {
    const result = transact({
      ticker: position.ticker,
      type: position.type,
      strike: position.strike,
      side: position.quantity < 0 ? "BUY" : "SELL",
      quantity: Math.abs(position.quantity),
      reason,
      system: true
    });
    if (!result.ok) throw new Error(result.message);
  }
  for (const [key, position] of [...Object.entries(state.strategyPositions)]) {
    const result = transactStrategy({
      ticker: position.ticker,
      type: position.type,
      strategyId: key,
      side: "SELL",
      quantity: position.quantity,
      reason,
      system: true
    });
    if (!result.ok) throw new Error(result.message);
  }
}

function enforceMaintenanceMargin() {
  const exposure = shortExposure();
  const hasShort = Object.values(state.positions).some((position) => position.quantity < 0)
    || Object.values(state.strategyPositions).some((position) =>
      position.type === "CUSTOM" && position.legs.some((leg) => leg.ratio < 0));
  if (!hasShort || portfolioEquity() + 1e-8 >= SETTINGS.maintenanceShortMargin * exposure) return false;
  liquidateAll("Automatic liquidation: maintenance short margin breached.");
  finishPendingOrders("CANCELLED", "Cancelled after a maintenance margin liquidation.");
  return true;
}

function finishPendingOrders(status, message) {
  let count = 0;
  for (const order of state.conditionalOrders) {
    if (order.status !== "PENDING") continue;
    order.status = status;
    order.message = message;
    count += 1;
  }
  return count;
}

function advanceIntradayPrices() {
  const seed = (state.seed ^ Math.imul(state.dayIndex + 1, 0x9E3779B9)
    ^ Math.imul(state.intradayTick + 1, 0x85EBCA6B)) >>> 0;
  const gaussian = normalGenerator(mulberry32(seed));
  const marketShock = gaussian();
  const idiosyncraticWeight = Math.sqrt(1 - 0.35 ** 2);
  const burstRandom = mulberry32(seed ^ 0xD1B54A35);
  if (!state.intradayBurst && burstRandom() < SETTINGS.intradayBurstProbability) {
    state.intradayBurst = {
      ticker: COMPANIES[Math.floor(burstRandom() * COMPANIES.length)].ticker,
      remaining: SETTINGS.intradayBurstMinTicks
        + Math.floor(burstRandom() * (SETTINGS.intradayBurstMaxTicks - SETTINGS.intradayBurstMinTicks + 1))
    };
  }
  const magnitudeRandom = mulberry32(seed ^ 0xA511E9B3);
  const prices = {};
  for (const company of COMPANIES) {
    const shock = 0.35 * marketShock + idiosyncraticWeight * gaussian();
    const burst = state.intradayBurst?.ticker === company.ticker;
    const min = burst ? SETTINGS.intradayBurstMoveMin : SETTINGS.intradayMoveMin;
    const max = burst ? SETTINGS.intradayBurstMoveMax : SETTINGS.intradayMoveMax;
    // Higher-volatility companies tend towards larger moves within the same bounds.
    const magnitude = min + (max - min) * magnitudeRandom() ** (AVERAGE_COMPANY_VOLATILITY / company.volatility);
    prices[company.ticker] = companyPrice(company.ticker) * (1 + (shock < 0 ? -magnitude : magnitude));
  }
  if (state.intradayBurst && --state.intradayBurst.remaining === 0) state.intradayBurst = null;
  state.livePrices = prices;
  state.intradayTick += 1;
}

function pauseMarketTimer() {
  if (marketTimerStartedAt === undefined) return;
  clearTimeout(marketTimer);
  marketTimer = undefined;
  state.marketTimeRemaining = Math.max(0, state.marketTimeRemaining - (performance.now() - marketTimerStartedAt));
  marketTimerStartedAt = undefined;
  saveState();
}

function startMarketTimer() {
  if (state.completed || document.hidden || marketTimerStartedAt !== undefined) return;
  marketTimerStartedAt = performance.now();
  marketTimer = setTimeout(() => {
    if (document.hidden) {
      pauseMarketTimer();
      return;
    }
    marketTimer = undefined;
    marketTimerStartedAt = undefined;
    if (state.completed) return;
    const tickStartedAt = performance.now();
    state.marketTimeRemaining = SETTINGS.marketUpdateMs;
    advanceIntradayPrices();
    const priceMarginCall = enforceMaintenanceMargin();
    const processed = processConditionalOrders();
    const marginCall = priceMarginCall || processed.marginCall;
    saveState();
    render();
    if (marginCall && !$("marginDialog").open) $("marginDialog").showModal();
    else if (processed.changed) showToast("Conditional order updated. See limit and stop-loss order history.");
    state.marketTimeRemaining = Math.max(0, SETTINGS.marketUpdateMs - (performance.now() - tickStartedAt));
    startMarketTimer();
  }, state.marketTimeRemaining);
}

function endTradingDay() {
  if (state.completed) return;
  pauseMarketTimer();
  const expired = finishPendingOrders("EXPIRED", "Expired at the end of the trading day.");
  const closingDay = state.dayIndex + 1;
  const closingPrices = Object.fromEntries(COMPANIES.map((company) => [company.ticker, companyPrice(company.ticker)]));
  state.dailyClosingPrices[state.dayIndex] = closingPrices;
  if (state.dayIndex < SETTINGS.tradingDays - 1) {
    const interest = state.cash * Math.expm1(SETTINGS.riskFreeRate / SETTINGS.daysPerYear);
    state.cash += interest;
    state.totalInterest += interest;
    state.marketOpenings[state.dayIndex + 1] = Object.fromEntries(COMPANIES.map((company) => [
      company.ticker,
      closingPrices[company.ticker] * marketPaths[company.ticker][state.dayIndex + 1] / marketPaths[company.ticker][state.dayIndex]
    ]));
    state.dayIndex += 1;
    state.livePrices = null;
    state.intradayTick = 0;
    state.intradayBurst = null;
    state.marketTimeRemaining = SETTINGS.marketUpdateMs;
    const marginCall = enforceMaintenanceMargin();
    const equity = portfolioEquity();
    state.lastDailyPnl = equity - state.dayStartEquity;
    state.daySummaries.push({ day: closingDay, closingEquity: round(equity), dailyPnl: round(state.lastDailyPnl), interest: round(interest) });
    state.dayStartEquity = equity;
    saveState();
    render();
    $("dayDialogTitle").textContent = `Day ${closingDay} has closed`;
    $("dayDialogMessage").textContent = `Day ${closingDay + 1} prices have been revealed across all ten companies.${expired ? ` ${expired} unfilled day ${expired === 1 ? "order expired" : "orders expired"}.` : ""}${marginCall ? " Maintenance margin was breached, so all positions were liquidated at the new prices." : ""}`;
    $("dayCloseEquity").textContent = money(equity);
    setPnl("dayClosePnl", state.lastDailyPnl, true);
    const benchmark = benchmarkResults().at(-1);
    $("dayBenchmarkEquity").textContent = money(benchmark.closingEquity);
    setPnl("dayBenchmarkPnl", benchmark.dailyPnl, true);
    $("continueButton").textContent = `Continue to Day ${closingDay + 1}`;
    $("dayDialog").showModal();
    startMarketTimer();
  } else {
    liquidateAll();
    const equity = portfolioEquity();
    state.lastDailyPnl = equity - state.dayStartEquity;
    state.daySummaries.push({ day: closingDay, closingEquity: round(equity), dailyPnl: round(state.lastDailyPnl), interest: 0 });
    state.completed = true;
    saveState();
    render();
    $("finalEquity").textContent = money(equity);
    setPnl("finalPnl", equity - SETTINGS.initialCash);
    $("finalOrders").textContent = integer(state.orders.length);
    $("finalFees").textContent = money(state.totalFees);
    $("completeDialogMessage").textContent = `All remaining shares and options have been liquidated at the Day 20 model prices.${expired ? ` ${expired} unfilled day ${expired === 1 ? "order expired" : "orders expired"}.` : ""}`;
    const benchmark = benchmarkResults().at(-1);
    $("finalBenchmarkEquity").textContent = money(benchmark.closingEquity);
    setPnl("finalBenchmarkPnl", benchmark.closingEquity - SETTINGS.initialCash, true);
    $("completeDialog").showModal();
  }
}

function downloadActivity() {
  if (!state.orders.length) return showToast("Place at least one order before downloading the activity log.");
  const fields = ["sequence", "day", "tradeDate", "ticker", "instrument", "side", "quantity", "price", "multiplier", "grossValue", "fee", "cashAfter", "orderType", "triggerPrice", "conditionalOrderId", "reason"];
  const csv = [fields.join(","), ...state.orders.map((order) => fields.map((field) => {
    let value = String(order[field] ?? (field === "orderType" ? (order.system ? "AUTOMATIC" : "MARKET") : ""));
    if ((field === "reason" || field === "instrument") && /^[\s]*[=+\-@]/.test(value)) value = `'${value}`;
    return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  }).join(","))].join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${MODULE_FILENAME}_${sessionMode === "practice" ? "practice_" : ""}activity_${state.seed.toString(16).padStart(8, "0")}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
  showToast("Trading activity downloaded.");
}

function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
}

function openResetDialog() {
  const practice = sessionMode === "practice";
  $("resetPassword").value = "";
  $("resetPassword").disabled = practice;
  $("resetPasswordField").hidden = practice;
  $("resetModeLabel").textContent = practice ? "Practice session" : "Protected submission session";
  $("resetError").hidden = true;
  $("resetDialog").showModal();
  setTimeout(() => $(practice ? "confirmResetButton" : "resetPassword").focus(), 50);
}

function refreshSession() {
  closingStrategyKey = null;
  closingStrategyTicket = null;
  marketPaths = generateMarket(state.seed);
  marketHistory = generateMarketHistory(state.seed);
  benchmarkCache = undefined;
  activityFilter = "ALL";
  populateCompanySelect();
  populateStrikeSelect();
  $("instrumentType").value = "SHARE";
  $("orderType").value = "MARKET";
  $("triggerPrice").value = "";
  document.querySelector('input[name="orderSide"][value="BUY"]').checked = true;
  $("quantityInput").value = "";
  $("reasonInput").value = "";
  $("characterCount").textContent = "0 / 280";
  $("strategyLegType").value = "SHARE";
  $("strategyLegSide").value = "BUY";
  $("strategyLegQuantity").value = "1";
  $("strategyLegStrike").dataset.ticker = "";
  $("strategyLegStrike").dataset.signature = "";
  document.querySelectorAll(".filter-button").forEach((button) => button.classList.toggle("active", button.dataset.filter === "ALL"));
}

function renderSessionMode() {
  const practice = sessionMode === "practice";
  $("practiceButton").setAttribute("aria-pressed", String(practice));
  $("sessionModeLabel").textContent = practice
    ? "Practice session · Reset without a password" : "Submission session · Password required to reset";
}

function switchSessionMode() {
  pauseMarketTimer();
  saveState();
  const studentName = state.studentName;
  const studentId = state.studentId;
  const nextMode = sessionMode === "practice" ? "submission" : "practice";
  const nextKey = nextMode === "practice" ? PRACTICE_STORAGE_KEY : SUBMISSION_STORAGE_KEY;
  const existing = localStorage.getItem(nextKey) !== null;
  sessionMode = nextMode;
  STORAGE_KEY = nextKey;
  state = loadState();
  if (!existing) {
    state.studentName = studentName;
    state.studentId = studentId;
  }
  refreshSession();
  saveState();
  localStorage.setItem(SESSION_MODE_KEY, sessionMode);
  renderSessionMode();
  render();
  startMarketTimer();
  showToast(existing
    ? `${sessionMode === "practice" ? "Practice" : "Submission"} session resumed.`
    : `${sessionMode === "practice" ? "Practice" : "Submission"} session started with a fresh market.`);
}

function confirmReset() {
  if (sessionMode === "submission" && $("resetPassword").value !== SETTINGS.resetPassword) {
    $("resetError").hidden = false;
    $("resetPassword").select();
    return;
  }
  pauseMarketTimer();
  const studentName = state.studentName;
  const studentId = state.studentId;
  state = initialState();
  state.studentName = studentName;
  state.studentId = studentId;
  refreshSession();
  saveState();
  $("resetDialog").close();
  render();
  startMarketTimer();
  window.scrollTo({ top: 0, behavior: "smooth" });
  showToast("A new random 10-company market has been generated.");
}

function bindEvents() {
  $("practiceButton").addEventListener("click", switchSessionMode);
  $("themeButton").setAttribute("aria-pressed", String(document.documentElement.dataset.theme === "dark"));
  $("themeButton").addEventListener("click", () => {
    const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("finn3101-theme", theme);
    document.documentElement.dataset.theme = theme;
    $("themeButton").setAttribute("aria-pressed", String(theme === "dark"));
    drawPerformanceCharts();
  });
  $("companyGrid").addEventListener("click", (event) => {
    const card = event.target.closest("[data-ticker]");
    if (card) selectCompany(card.dataset.ticker);
  });
  $("marketMoversLists").addEventListener("click", (event) => {
    const button = event.target.closest("[data-ticker]");
    if (button) selectCompany(button.dataset.ticker);
  });
  $("optionChainBody").addEventListener("click", (event) => {
    const button = event.target.closest(".chain-trade");
    if (button) chooseInstrument(button.dataset.ticker, button.dataset.type, Number(button.dataset.strike));
  });
  $("portfolioBody").addEventListener("click", (event) => {
    const button = event.target.closest(".close-position");
    if (button) prepareClose(button.dataset.key);
    const strategyButton = event.target.closest(".close-strategy");
    if (strategyButton) prepareStrategyClose(strategyButton.dataset.key);
  });
  $("orderCompany").addEventListener("change", (event) => selectCompany(event.target.value));
  $("strategyBuildToggle").addEventListener("click", () => {
    const draft = currentStrategyTicket();
    draft.active = !draft.active;
    if (draft.active) draft.snapshot = strategySnapshot(draft.ticker);
    saveState();
    renderStrategyTicket();
  });
  $("strategyCompany").addEventListener("change", (event) => {
    currentStrategyTicket().ticker = event.target.value;
    selectCompany(event.target.value);
  });
  $("strategySide").addEventListener("change", (event) => {
    if (event.target.value === "SELL" && !closingStrategyKey) {
      event.target.value = "BUY";
      showToast("Choose Close on an existing strategy in portfolio positions.");
      return;
    }
    if (event.target.value === "BUY") {
      closingStrategyKey = null;
      closingStrategyTicket = null;
    }
    renderStrategyTicket();
  });
  $("strategyNewButton").addEventListener("click", () => {
    closingStrategyKey = null;
    closingStrategyTicket = null;
    const draft = currentStrategyTicket();
    if (!draft.active) {
      draft.active = true;
      draft.snapshot = strategySnapshot(draft.ticker);
      saveState();
    }
    renderStrategyTicket();
  });
  for (const [id, field, eventName] of [
    ["strategyName", "name", "input"], ["strategyQuantity", "quantity", "input"],
    ["strategyOrderType", "orderType", "change"], ["strategyTriggerPrice", "triggerPrice", "input"],
    ["strategyReason", "reason", "input"]
  ]) {
    $(id).addEventListener(eventName, (event) => {
      currentStrategyTicket()[field] = event.target.value;
      if (!closingStrategyKey) saveState();
      renderStrategyTicket();
    });
  }
  $("strategyLegType").addEventListener("change", renderStrategyTicket);
  $("strategyLegStrike").addEventListener("change", renderStrategyTicket);
  $("addStrategyLegButton").addEventListener("click", () => {
    if (closingStrategyKey) return;
    const draft = currentStrategyTicket();
    if (!draft.active) return showToast("Start building a strategy before adding a leg.");
    const quantity = Number($("strategyLegQuantity").value);
    if (!Number.isSafeInteger(quantity) || quantity <= 0) return showToast("Enter a positive whole-number leg quantity.");
    const type = $("strategyLegType").value;
    const strike = $("strategyLegStrike");
    const leg = { type, strike: type === "SHARE" ? null : strike.selectedIndex === 0
      ? draft.snapshot.spot : Number(strike.value),
      ratio: ($("strategyLegSide").value === "BUY" ? 1 : -1) * quantity };
    if (!validStrategyLegs(draft.ticker, [leg])) return showToast("Enter a valid leg and positive whole-number quantity.");
    draft.legs.push(leg);
    strike.selectedIndex = 0;
    saveState();
    renderStrategyTicket();
  });
  $("strategyLegList").addEventListener("click", (event) => {
    const button = event.target.closest(".remove-strategy-leg");
    if (!button || closingStrategyKey) return;
    const draft = currentStrategyTicket();
    const index = Number(button.dataset.index);
    if (!Number.isInteger(index) || index < 0 || index >= draft.legs.length) return;
    draft.legs.splice(index, 1);
    saveState();
    renderStrategyTicket();
  });
  $("executeStrategyButton").addEventListener("click", submitStrategyOrder);
  $("instrumentType").addEventListener("change", () => { populateStrikeSelect(); renderTicket(); });
  $("orderType").addEventListener("change", renderTicket);
  $("strikeSelect").addEventListener("change", renderTicket);
  $("quantityInput").addEventListener("input", renderTicket);
  document.querySelectorAll('input[name="orderSide"]').forEach((input) => input.addEventListener("change", renderTicket));
  $("reasonInput").addEventListener("input", (event) => { $("characterCount").textContent = `${event.target.value.length} / 280`; });
  $("executeOrderButton").addEventListener("click", submitOrder);
  $("conditionalBody").addEventListener("click", (event) => {
    const button = event.target.closest(".cancel-order");
    if (!button) return;
    const order = state.conditionalOrders.find((item) => item.id === Number(button.dataset.orderId));
    if (!order || order.status !== "PENDING") return showToast("That order is no longer pending.");
    order.status = "CANCELLED";
    order.message = "Cancelled by student.";
    saveState();
    render();
    showToast("Day order cancelled.");
  });
  $("tradeSharesButton").addEventListener("click", () => chooseInstrument(state.selectedTicker, "SHARE"));
  $("endDayButton").addEventListener("click", endTradingDay);
  $("continueButton").addEventListener("click", () => $("dayDialog").close());
  $("closeMarginButton").addEventListener("click", () => $("marginDialog").close());
  $("closeCompleteButton").addEventListener("click", () => $("completeDialog").close());
  $("downloadButton").addEventListener("click", downloadActivity);
  $("finalDownloadButton").addEventListener("click", downloadActivity);
  $("downloadPerformanceButton").addEventListener("click", downloadPerformanceReport);
  $("finalPerformanceButton").addEventListener("click", downloadPerformanceReport);
  $("studentName").addEventListener("input", (event) => { state.studentName = event.target.value; saveState(); });
  $("studentId").addEventListener("input", (event) => { state.studentId = event.target.value; saveState(); });
  $("resetButton").addEventListener("click", openResetDialog);
  $("confirmResetButton").addEventListener("click", confirmReset);
  $("resetPassword").addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); confirmReset(); } });
  document.querySelectorAll(".filter-button").forEach((button) => button.addEventListener("click", () => {
    activityFilter = button.dataset.filter;
    document.querySelectorAll(".filter-button").forEach((item) => item.classList.toggle("active", item === button));
    renderActivity();
  }));
  window.addEventListener("resize", () => {
    clearTimeout(chartResizeTimer);
    chartResizeTimer = setTimeout(() => {
      renderChart(state.selectedTicker);
      renderStrategyTicket();
      drawPerformanceCharts();
    }, 120);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pauseMarketTimer();
    else startMarketTimer();
  });
  window.addEventListener("pagehide", pauseMarketTimer);
  window.addEventListener("pageshow", startMarketTimer);
}

function boot() {
  const savedMode = localStorage.getItem(SESSION_MODE_KEY);
  sessionMode = ["practice", "submission"].includes(savedMode)
    ? savedMode : localStorage.getItem(SUBMISSION_STORAGE_KEY) !== null ? "submission" : "practice";
  STORAGE_KEY = sessionMode === "practice" ? PRACTICE_STORAGE_KEY : SUBMISSION_STORAGE_KEY;
  state = loadState();
  marketPaths = generateMarket(state.seed);
  marketHistory = generateMarketHistory(state.seed);
  populateCompanySelect();
  populateStrikeSelect();
  bindEvents();
  renderSessionMode();
  render();
  startMarketTimer();
}

boot();
