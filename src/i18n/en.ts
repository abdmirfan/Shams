export const en = {
  appName: "Shams",
  rail: { model: "Model", site: "Site", sun: "Sun & Shadows", sunHours: "Sun Hours", radiation: "Radiation", daylight: "Daylight", climate: "Climate charts", ventilation: "Ventilation", export: "Export" },
  comingSoon: "Coming in a later stage of v1.",
  open: "Open model…", openHint: "Drop an OBJ or Rhino .3dm file here, or click Open model.",
  units: "Units", mm: "mm", cm: "cm", m: "m", upAxis: "Up axis",
  report: { title: "Import report", size: "Size", triangles: "Triangles", layers: "Layers", meshesFixed: "Degenerate faces removed", unitWarn: "This model looks {h} m tall. Are the units right?", noMesh: "{n} objects had no render mesh and were skipped. In Rhino, save normally (not \"Save Small\") so meshes are stored.", recentred: "Model moved to the origin for viewing." },
  site: { city: "City", north: "North angle (°)", lat: "Latitude", lon: "Longitude", tz: "Time zone", climate: "Climate data" },
  time: { date: "Date", time: "Time", play: "Play", pause: "Pause", sunrise: "Sunrise", noon: "Solar noon", sunset: "Sunset", alt: "Sun altitude", az: "Sun azimuth", keyDates: "Key dates", eqMar: "21 Mar · equinox", solJun: "21 Jun · longest day", eqSep: "23 Sep · equinox", solDec: "21 Dec · shortest day", today: "Today", quickTimes: "Quick times", options: "Time options", clock: "Clock", h24: "24-hour", h12: "12-hour", base: "Time shown as", local: "Local clock (UTC+3)", solar: "Solar time", step: "Slider step", speed: "Play speed", perSec: "{n} per second", min: "{n} min", hour: "{n} h", solarNote: "Solar time: the sun is due south at 12:00." },
  views: { top: "Top", north: "North", east: "East", south: "South", west: "West", iso: "Iso", persp: "Perspective", fit: "Zoom extents", ortho: "Parallel", fromSun: "View from sun" },
  nav: { scheme: "Mouse", rhino: "Rhino", sketchup: "SketchUp", revit: "Revit" },
  sunpath: { show: "Sun path", months: "Month arcs", hours: "Hour lines", shadows: "Shadows" },
  lang: "العربية",
  gpu: { using: "Graphics", integratedWarn: "Shams is running on the integrated GPU. Set Windows Graphics settings to High performance for Shams for smoother 3D." },
  monthsShort: ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"],
  months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  compass: { N: "N", E: "E", S: "S", W: "W" },
};
export type Strings = typeof en;
