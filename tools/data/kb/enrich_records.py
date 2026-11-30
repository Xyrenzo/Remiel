"""Records added by KB-ENRICH. Existing ids are unchanged; their new texts are in enrich_content.py."""
from curated import PLACES, P, desc

by_id = {p["id"]: p for p in PLACES}
# Spelling a tourist used for the reserve; without it "Ustyurt" alone links only the plateau.
by_id["ustyurt-reserve"]["aliases"] = list(dict.fromkeys(
    [*by_id["ustyurt-reserve"]["aliases"], "Ustyurt заповедник", "заповедник Устюрт"]))

P("airakty", "natural_landmark", "node/5139284550",
  ("Айрақты", "Айракты (Долина замков)", "Airakty (Valley of Castles)"),
  ["Айракты", "Жайракты", "Жайрақты", "Шоманай", "Долина замков", "Қамалдар аңғары", "Valley of Castles", "Airakty",
   "Ayrakty", "Айракты-Шоманай"], key=True,
  fields={"description": desc(
      "Картадағы нүкте — OpenStreetMap-та «Жайракты» деп белгіленген шың.",
      "Координата записи — вершина, отмеченная в OpenStreetMap как «Жайракты».",
      "The record's coordinate is a summit mapped in OpenStreetMap as “Zhairakty”.", confidence="low")})
PLACES[-1]["geo_note"] = ("OSM peak 'Жайракты'. OrexCA gives Zhairakty and Shomanai as other names of Airakty; "
                          "the exact viewpoint of the Valley of Castles is not confirmed.")

P("kyzylkup", "natural_landmark", "node/13830188677", ("Қызылкүп", "Урочище Кызылкуп", "Kyzylkup tract"),
  ["Кызылкуп", "Қызылқұп", "Kyzylkup"],
  fields={"description": desc(
      "OpenStreetMap деректерінде жартас (жарқабақ) ретінде белгіленген.",
      "Отмечен в OpenStreetMap как обрыв (скальная стенка).", "Mapped in OpenStreetMap as a cliff.",
      confidence="low")})

P("kz-emergency-numbers", "organization", None,
  ("Қазақстандағы жедел нөмірлер", "Экстренные номера в Казахстане", "Emergency numbers in Kazakhstan"),
  ["экстренные номера", "номера экстренных служб", "жедел нөмірлер", "emergency numbers"], key=True,
  sources=("dchs", "tourism-main"))

P("mangystau-steppe-safety", "zone", None,
  ("Маңғыстау даласындағы сапар қауіпсіздігі", "Безопасность поездок по степи Мангистау",
   "Safety of travel in the Mangystau steppe"),
  ["безопасность в степи", "дала қауіпсіздігі", "steppe safety"], key=True)
