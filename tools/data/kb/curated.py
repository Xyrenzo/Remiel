"""Hand-curated KB records (key places, sacred sites, nature, museums, organisations).

Rules of this file:
  * every sentence must be supported by a source listed on the record;
  * sacred sites get `rules` only from an official / UNESCO / legal source (none found => absent);
  * ru is authored by an AI assistant, kk and en are machine translations; see data/manifests/kb.json for the published review status;
  * coordinates always come from the referenced OSM object (never typed by hand).
"""

# ---------------------------------------------------------------- shared sources
SOURCES = {
    "unesco-list": {
        "kind": "unesco", "url": "https://whc.unesco.org/en/list/1760/",
        "title": "Rock Mosques and Associated Sacred Sites of Mangystau (No. 1760)",
        "publisher": "UNESCO World Heritage Centre", "license": "description CC BY-SA IGO 3.0",
        "accessed_at": "2026-11-28",
    },
    "unesco-decision": {
        "kind": "unesco", "url": "https://whc.unesco.org/en/decisions/9174/",
        "title": "Decision 48 COM 8B.20", "publisher": "UNESCO World Heritage Committee",
        "license": "facts cited with link", "accessed_at": "2026-11-28",
    },
}

SERIES_RU = "«Скальные мечети и связанные с ними сакральные объекты Мангистау»"
SERIES_KK = "«Маңғыстаудың жартас мешіттері және онымен байланысты киелі нысандар»"
SERIES_EN = "“Rock Mosques and Associated Sacred Sites of Mangystau”"


def T(kk, ru, en):
    return {"kk": kk, "ru": ru, "en": en}


def F(text, sources=("osm",), basis="stated", confidence="medium", **extra):
    return dict(text=text, source_ids=list(sources), basis=basis, confidence=confidence, **extra)


UNESCO_HERITAGE = F(
    T(f"ЮНЕСКО-ның Дүниежүзілік мұра тізіміне 2026 жылы енгізілген (48 COM 8B.20 шешімі, (ii) және (iii) критерийлері) {SERIES_KK} сериялық нысанының (№ 1760) бес бөлігінің бірі. Барлық бөліктері республикалық маңызы бар тарих және мәдениет ескерткіштерінің мемлекеттік тізімінде.",
      f"Одна из пяти частей серийного объекта {SERIES_RU} (№ 1760), внесённого в Список всемирного наследия ЮНЕСКО в 2026 году (решение 48 COM 8B.20, критерии (ii) и (iii)). Все части объекта входят в государственный список памятников истории и культуры республиканского значения.",
      f"One of the five component parts of the serial property {SERIES_EN} (No. 1760), inscribed on the UNESCO World Heritage List in 2026 (decision 48 COM 8B.20, criteria (ii) and (iii)). All component parts are on the State List of Historical and Cultural Monuments of Republican Significance."),
    ("unesco-decision", "unesco-list"), confidence="high")

UNESCO_FLAG = {
    "status": "world_heritage", "property": "Rock Mosques and Associated Sacred Sites of Mangystau",
    "ref": "1760", "year": 2026, "decision": "48 COM 8B.20", "url": "https://whc.unesco.org/en/list/1760/",
}


NO_RULES = ("`rules` intentionally absent: no official or primary text listing visiting rules was found "
            "(decision 48 COM 8B.20 mentions codes of conduct but does not list them).")


def unesco_description(name_kk, name_ru, name_en):
    return F(
        T(f"{name_kk} — жартасқа қашалған («жер асты») мешіті және іргелес қорымы бар киелі кешен. ЮНЕСКО сипаттамасы бойынша сериядағы киелі орындардың әрқайсысы сопылық ұстаздың есімімен байланысты; олар ғасырлар бойы маңызды зиярат орны болып келеді.",
          f"{name_ru} — сакральный комплекс с высеченной в скале («подземной») мечетью и прилегающим некрополем. По описанию ЮНЕСКО, каждый из сакральных объектов серии связан с именем суфийского наставника; на протяжении веков это важные места паломничества.",
          f"{name_en} is a sacred complex with a rock-cut (“underground”) mosque and an adjacent burial ground. According to UNESCO, each sacred site of the series is associated with a Sufi master, and the sites have been important pilgrimage destinations for centuries."),
        ("unesco-list", "unesco-decision"), confidence="high",
        notes="Dating: list page says 12th-18th c., decision 48 COM 8B.20 brief synthesis says 12th-14th c.; dates intentionally omitted. " + NO_RULES)


def desc(kk, ru, en, sources=("osm",), confidence="medium", **extra):
    return F(T(kk, ru, en), sources, confidence=confidence, **extra)


# Each record: id, type, osm (ref in the pinned extract), wikidata (optional QID),
# names (kk, ru, en), aliases, fields, flags.
PLACES = []


def P(pid, ptype, osm, names, aliases=(), wikidata=None, key=False, sacred=False, unesco=None, fields=None,
      sources=()):
    PLACES.append(dict(id=pid, type=ptype, osm=osm, wikidata=wikidata, names=T(*names), aliases=list(aliases),
                       key=key, sacred=sacred, unesco=unesco, fields=fields or {}, extra_sources=list(sources)))


# ---------------------------------------------------------------- UNESCO components
def component(pid, osm, wikidata, names, aliases):
    P(pid, "sacred_site", osm, names, aliases, wikidata=wikidata, key=True, sacred=True, unesco=UNESCO_FLAG,
      sources=("unesco-list", "unesco-decision"),
      fields={"description": unesco_description(*names), "heritage": UNESCO_HERITAGE})


component("beket-ata", "node/7333171289", "Q25490231",
          ("Бекет-Ата", "Бекет-Ата", "Beket-Ata"),
          ["Бекет ата", "Бекет-Ата жер асты мешіті", "подземная мечеть Бекет-Ата", "мечеть Бекет-Ата",
           "Beket Ata", "Beket Ata underground mosque", "Бекетата", "Огланды"])
component("shopan-ata", "node/11775547571", "Q16431861",
          ("Шопан-Ата", "Шопан-Ата", "Shopan-Ata"),
          ["Шопан ата", "Шопан ата мешіті", "подземная мечеть Шопан-Ата", "Shopan Ata", "Chopan-Ata",
           "Шопаната", "Чопан-Ата"])
component("shakpak-ata", "node/4693827695", "Q12570052",
          ("Шақпақ-Ата", "Шакпак-Ата", "Shakpak-Ata"),
          ["Шақпақ ата", "Шақпақ ата мешіті", "мечеть Шакпак-Ата", "Shakpak Ata", "Shaqpaq Ata", "Шакпаката"])
component("karaman-ata", "node/11782631569", "Q12574605",
          ("Қараман-Ата", "Караман-Ата", "Karaman-Ata"),
          ["Қараман ата", "Қараман ата мешіті", "мечеть Караман-Ата", "Karaman Ata", "Qaraman Ata"])
component("sultan-epe", "node/11772083289", "Q12563915",
          ("Сұлтан-Епе", "Султан-Эпе", "Sultan-Epe"),
          ["Сұлтан епе", "Сұлтан епе мешіті", "Султан Эпе", "Султан-Епе", "мечеть Султан-Эпе",
           "Sultan Epe", "Sultan Upi"])

P("rock-mosques-unesco-series", "zone", None,
  ("Маңғыстаудың жартас мешіттері (ЮНЕСКО)", "Скальные мечети Мангистау (объект ЮНЕСКО)",
   "Rock Mosques of Mangystau (UNESCO property)"),
  ["скальные мечети Мангистау", "подземные мечети Мангистау", "Маңғыстаудың жер асты мешіттері",
   "underground mosques of Mangystau", "Rock Mosques and Associated Sacred Sites of Mangystau"],
  key=True, unesco=UNESCO_FLAG, sources=("unesco-list", "unesco-decision"),
  fields={
      "description": desc(
          "Бес киелі орыннан тұратын сериялық нысан: Бекет-Ата, Шопан-Ата, Қараман-Ата, Шақпақ-Ата және Сұлтан-Епе. «Жер асты мешіттері» табиғи үңгірлерде, жартаста немесе жерді қазып жасалған; кешендерде аулалар, су көздері, киелі ағаштар, соқпақтар мен қорымдар бар.",
          "Серийный объект из пяти сакральных мест: Бекет-Ата, Шопан-Ата, Караман-Ата, Шакпак-Ата и Султан-Эпе. «Подземные мечети» устроены в естественных пещерах, вырублены в скале или выкопаны в земле; в комплексах есть дворы, источники воды, священные деревья, тропы и кладбища.",
          "A serial property of five sacred sites: Beket-Ata, Shopan-Ata, Karaman-Ata, Shakpak-Ata and Sultan-Epe. The “underground mosques” are set in natural caves, carved into rock or dug into the ground; the complexes include courtyards, water sources, sacred trees, paths and cemeteries.",
          ("unesco-list", "unesco-decision"), confidence="high"),
      "heritage": F(
          T(f"ЮНЕСКО-ның Дүниежүзілік мұра тізіміне 2026 жылы енгізілген: {SERIES_KK}, № 1760, 48 COM 8B.20 шешімі, (ii) және (iii) критерийлері. Нысан аумағы 91,88 га, буферлік аймағы 501,75 га. Бұл алдын ала тізім емес, Дүниежүзілік мұра тізімі.",
            f"Внесён в Список всемирного наследия ЮНЕСКО в 2026 году: {SERIES_RU}, № 1760, решение 48 COM 8B.20, критерии (ii) и (iii). Площадь объекта 91,88 га, буферной зоны — 501,75 га. Это именно Список всемирного наследия, а не Предварительный список.",
            f"Inscribed on the UNESCO World Heritage List in 2026: {SERIES_EN}, No. 1760, decision 48 COM 8B.20, criteria (ii) and (iii). Property area 91.88 ha, buffer zone 501.75 ha. This is the World Heritage List itself, not the Tentative List."),
          ("unesco-list", "unesco-decision"), confidence="high"),
  })

P("mangystau-history-reserve", "organization", None,
  ("Маңғыстау мемлекеттік тарихи-мәдени қорығы", "Мангистауский государственный историко-культурный заповедник",
   "Mangystau State Historical and Cultural Reserve"),
  ["тарихи-мәдени қорық", "историко-культурный заповедник", "музей-заповедник Мангистау", "Mangystau museum reserve"],
  sources=("unesco-decision",),
  fields={"description": desc(
      "Маңғыстау облысы мәдениет басқармасының мекемесі. 48 COM 8B.20 шешімі бойынша ЮНЕСКО нысанының бөліктерін өңірлік деңгейде тікелей басқарады. Киелі орындарды дәстүрлі түрде шырақшылар да күтеді.",
      "Учреждение управления культуры Мангистауской области. Согласно решению 48 COM 8B.20, на региональном уровне непосредственно управляет частями объекта ЮНЕСКО. Традиционно за святынями ухаживают также ширакши — хранители.",
      "An institution of the Mangystau Region Department of Culture. According to decision 48 COM 8B.20, it directly manages the component parts of the UNESCO property at regional level. The shrines are also traditionally looked after by shirakshi (keepers).",
      ("unesco-decision",), confidence="high")})


# ---------------------------------------------------------------- other sacred sites
def shrine(pid, osm, names, aliases, d, wikidata=None, key=False, confidence="low"):
    P(pid, "sacred_site", osm, names, aliases, wikidata=wikidata, key=key, sacred=True,
      fields={"description": desc(*d, confidence=confidence,
                                  notes="`rules` intentionally absent: no official or primary source with visiting "
                                        "rules was found.")})


shrine("adai-ata", "node/2697894181", ("Адай-Ата", "Адай-Ата", "Adai-Ata"),
       ["Адай ата", "Adai Ata"],
       ("OpenStreetMap деректерінде мұсылмандардың киелі орны ретінде белгіленген. Келу ережелері расталған дереккөздерден табылмады.",
        "В OpenStreetMap отмечено как мусульманское культовое место. Правила посещения в подтверждённых источниках не найдены.",
        "Marked in OpenStreetMap as a Muslim place of worship. No visiting rules were found in confirmed sources."))
shrine("manata-holy-place", "node/1480778270", ("Манаты-ата киелі орны", "Святое место Манаты-ата", "Manaty-Ata holy place"),
       ["Манаты-Ата", "Манаты ата", "Manata"],
       ("OpenStreetMap деректерінде «Манаты-ата киелі орны» деп белгіленген. Басқа расталған мәліметтер табылмады.",
        "В OpenStreetMap отмечено как «Святое место Манаты-ата». Других подтверждённых сведений не найдено.",
        "Marked in OpenStreetMap as the “Manaty-Ata holy place”. No other confirmed information was found."))
shrine("masat-ata", "node/11968509469", ("Масат-Ата жер асты мешіті", "Подземная мечеть Масат-Ата", "Masat-Ata underground mosque"),
       ["Масат ата", "Масат-Ата", "Masat Ata"],
       ("OpenStreetMap деректерінде жер асты мешіті ретінде белгіленген. ЮНЕСКО сериясының құрамына кірмейді.",
        "В OpenStreetMap отмечена как подземная мечеть. В серию объектов ЮНЕСКО не входит.",
        "Marked in OpenStreetMap as an underground mosque. It is not part of the UNESCO series."))
shrine("makhtum-baba", "node/11968507369", ("Махтұм баба мешіті", "Мечеть Махтум-баба", "Makhtum-Baba mosque"),
       ["Махтум баба", "Makhtum Baba"],
       ("OpenStreetMap деректерінде мұсылмандардың ғибадат орны ретінде белгіленген.",
        "В OpenStreetMap отмечена как мусульманское культовое место.",
        "Marked in OpenStreetMap as a Muslim place of worship."))
shrine("kenty-baba", "way/369352125", ("Кенті баба қорымы", "Некрополь Кенты-баба", "Kenty-Baba necropolis"),
       ["Кенти баба", "Кенты Баба", "Kentti baba"],
       ("OpenStreetMap деректерінде некрополь және мұсылмандардың киелі орны ретінде белгіленген.",
        "В OpenStreetMap отмечен как некрополь и мусульманское культовое место.",
        "Marked in OpenStreetMap as a necropolis and Muslim place of worship."))


# ---------------------------------------------------------------- nature and landmarks
def land(pid, ptype, osm, names, aliases, d, wikidata=None, key=False, fields=None, confidence="medium", sources=()):
    fl = {"description": desc(*d, sources=("osm", "wikidata") if wikidata else ("osm",), confidence=confidence)}
    fl.update(fields or {})
    P(pid, ptype, osm, names, aliases, wikidata=wikidata, key=key, fields=fl, sources=sources)


land("bozzhyra", "natural_landmark", "node/4282130412", ("Бозжыра", "Бозжыра", "Bozzhyra"),
     ["урочище Бозжыра", "Бозжира", "Босжира", "урочище Босжира", "Бозжыра шатқалы", "Бозжыра трактісі",
      "Bozjyra", "Bosjira", "Bozzhira", "Boszhira"],
     ("Маңғыстау облысындағы табиғи шатқал. OpenStreetMap деректерінде оның маңында бірнеше шолу нүктесі белгіленген.",
      "Природное урочище в Мангистауской области. В OpenStreetMap рядом с ним отмечено несколько смотровых точек.",
      "A natural tract in Mangystau Region. OpenStreetMap marks several viewpoints around it."),
     wikidata="Q124221981", key=True)
land("tuzbair", "natural_landmark", "relation/5965693", ("Тұзбайыр", "Тузбаир", "Tuzbair"),
     ["сор Тузбаир", "солончак Тузбаир", "Тузбайыр", "Тұзбайыр соры", "Tuzbayir", "Tuzbair salt marsh"],
     ("OpenStreetMap деректерінде Тұзбайыр соры (тұзды алап) ретінде белгіленген; жанында шолу нүктелері бар.",
      "Сор Тузбаир: в OpenStreetMap отмечен как солончаковый водный объект; рядом отмечены смотровые точки.",
      "Tuzbair salt flat (sor): mapped in OpenStreetMap as a salt water body, with viewpoints marked nearby."),
     wikidata="Q12567075", key=True)
land("sherkala", "natural_landmark", "node/3725910223", ("Шерқала", "Шеркала", "Sherkala"),
     ["гора Шеркала", "Шерқала тауы", "Шер-Кала", "Sher-Kala", "Sherqala", "Sherkala mountain"],
     ("Маңғыстаудағы Шерқала тауы.", "Гора Шеркала в Мангистау.", "Sherkala, a mountain in Mangystau."),
     wikidata="Q616509", key=True)
land("torysh", "natural_landmark", "node/12804546879", ("Торыш", "Торыш (долина шаров)", "Torysh (Valley of Balls)"),
     ["Торыш", "долина шаров", "Долина шаров Торыш", "Шарлар алқабы", "Valley of Balls", "Torysh", "Torysh valley"],
     ("Шетпе маңындағы шар тәрізді тастары бар алқап.",
      "Долина близ Шетпе с камнями шарообразной формы (конкрециями).",
      "A valley near Shetpe with ball-shaped rocks."),
     wikidata="Q48816047", key=True)
land("karagiye", "natural_landmark", "node/11890689571", ("Қарақия ойпаты", "Впадина Карагие", "Karagiye Depression"),
     ["Карагие", "Карагия", "Қарақия", "впадина Батыр", "Karagiye", "Karagie", "Qaraqiya"],
     ("Маңғыстаудағы ойпат. OpenStreetMap белгісінде теңіз деңгейінен 132 м төмен деп көрсетілген.",
      "Впадина на полуострове Мангышлак. В подписи OpenStreetMap указано: 132 м ниже уровня моря.",
      "A depression on the Mangyshlak peninsula. The OpenStreetMap label gives 132 m below sea level."),
     wikidata="Q378582", key=True)
land("zhygylgan", "natural_landmark", "way/528535088", ("Жығылған", "Жыгылган (Упавшая земля)", "Zhygylgan (Fallen Land)"),
     ["Жыгылган", "Упавшая земля", "оползень Жыгылган", "Жығылған ойысы", "Zhygylgan", "Fallen Land"],
     ("OpenStreetMap деректерінде көшкін орны ретінде белгіленген табиғи нысан.",
      "Природный объект, отмеченный в OpenStreetMap как оползень (каменная осыпь).",
      "A natural feature mapped in OpenStreetMap as a landslide (scree area)."), key=True)
land("kokala", "attraction", "node/8573924017", ("Көкала", "Кокала", "Kokala"),
     ["Қоқала", "Kokkala"],
     ("OpenStreetMap деректерінде туристік көрікті жер ретінде белгіленген.",
      "Отмечена в OpenStreetMap как туристическая достопримечательность.",
      "Marked in OpenStreetMap as a tourist attraction."), confidence="low")
land("ybykty-say", "natural_landmark", "way/1376979272", ("Ыбықты сайы", "Каньон Ыбыкты-Сай", "Ybykty Say canyon"),
     ["Ыбыкты сай", "Ybykty Say", "Ybyqty sai"],
     ("OpenStreetMap деректерінде шатқал (каньон) ретінде белгіленген.",
      "Отмечен в OpenStreetMap как ущелье (каньон).", "Mapped in OpenStreetMap as a gorge (canyon)."))
land("saura-canyon", "natural_landmark", "node/5105661924", ("Саура шатқалы", "Каньон Саура", "Saura Canyon"),
     ["ущелье Саура", "Saura"],
     ("OpenStreetMap деректерінде көрікті жер (шатқал) ретінде белгіленген.",
      "Отмечен в OpenStreetMap как достопримечательность (каньон).",
      "Marked in OpenStreetMap as an attraction (canyon)."), confidence="low")
land("tamshaly-gorge", "natural_landmark", "node/8458598398", ("Тамшалы шатқалы", "Ущелье Тамшалы", "Tamshaly gorge"),
     ["Тамшалы шатқалы", "Tamshaly canyon"],
     ("OpenStreetMap деректерінде шатқал ретінде белгіленген.",
      "Отмечено в OpenStreetMap как ущелье.", "Mapped in OpenStreetMap as a gorge."))
land("blue-bay", "attraction", "node/7947784986", ("Көгілдір шығанақ", "Голубая бухта", "Blue Bay"),
     [],
     ("OpenStreetMap деректерінде көрікті жер ретінде белгіленген.",
      "Отмечена в OpenStreetMap как достопримечательность.", "Marked in OpenStreetMap as an attraction."),
     confidence="low")
land("bokty-mountain", "natural_landmark", "node/6341794847", ("Бөкті тауы", "Гора Бокты", "Mount Bokty"),
     ["Бокты", "Бөкті", "Bokty", "Bokty mountain"],
     ("OpenStreetMap деректерінде тау шыңы ретінде белгіленген.",
      "Отмечена в OpenStreetMap как горная вершина.", "Mapped in OpenStreetMap as a peak."))
land("akpan-salt-flat", "natural_landmark", "way/677288124", ("Ақпан соры", "Солончак Акпан", "Akpan salt flat"),
     ["сор Акпан", "Akpan sor"],
     ("OpenStreetMap деректерінде сор ретінде белгіленген.",
      "Отмечен в OpenStreetMap как солончак.", "Mapped in OpenStreetMap as a salt flat."))
land("ustyurt-plateau", "natural_landmark", "node/5784029453", ("Үстірт үстірті", "Плато Устюрт", "Ustyurt Plateau"),
     ["Устюрт", "Үстірт", "Усть-Юрт", "Ustyurt", "Ustirt"],
     ("Үстірт — ірі үстірт. Бұл жазбадағы координата — картадағы шартты нүкте ғана, ол бару нүктесі емес.",
      "Устюрт — обширное плато. Координата записи — условная точка на карте, а не место для посещения.",
      "Ustyurt is a large plateau. The coordinate of this record is only a map label point, not a destination."),
     wikidata="Q913329")
land("dead-kultuk", "natural_landmark", "node/4807082338", ("Өлі Қолтық", "Залив Мёртвый Култук", "Dead Kultuk"),
     ["Мёртвый Култук", "Мертвый Култук", "Өлі қолтық шығанағы"],
     ("Маңғыстау облысындағы шығанақ.", "Залив в Мангистауской области.", "A bay (inlet) in Mangystau Region."),
     wikidata="Q4310520")
land("kaydak-inlet", "natural_landmark", "node/2615829721", ("Қайдақ", "Кайдак", "Kaydak Inlet"),
     ["сор Кайдак", "залив Кайдак", "Sor Kaydak"],
     ("Маңғыстау облысындағы шығанақ.", "Залив в Мангистауской области.", "An inlet in Mangystau Region."),
     wikidata="Q4208594")
land("tyub-karagan-cape", "natural_landmark", "node/8458598397", ("Түпқараған мүйісі", "Мыс Тюб-Караган", "Cape Tyub-Karagan"),
     ["Тюб-Караган", "Tupkaragan cape", "Tyub-Karagan"],
     ("Каспий жағалауындағы мүйіс.", "Мыс на побережье Каспийского моря.", "A cape on the Caspian coast."))
land("karaganye-batyr-lake", "natural_landmark", "relation/9587538", ("Батыр көлі", "Озеро Батыр", "Lake Batyr"),
     [], ("OpenStreetMap деректерінде су айдыны ретінде белгіленген.",
          "Отмечено в OpenStreetMap как водный объект.", "Mapped in OpenStreetMap as a water body."))
land("otpan-tau", "natural_landmark", "node/5139284595", ("Отпан тауы", "Гора Отпан", "Mount Otpan"),
     ["Отпантау", "Отпан-тау", "Otpan", "Otpan Tau"],
     ("OpenStreetMap деректерінде тау шыңы ретінде белгіленген.",
      "Отмечена в OpenStreetMap как горная вершина.", "Mapped in OpenStreetMap as a peak."))

# ---------------------------------------------------------------- heritage sites, museums, viewpoints
land("novoaleksandrovsky-fort", "heritage_site", "way/532780366",
     ("Новоалександровск бекінісі", "Форт Новоалександровский", "Novoaleksandrovsky Fort"),
     ["Новоалександровское укрепление", "Кызылташ"],
     ("OpenStreetMap деректерінде Қызылташ шатқалындағы бекініс қирандылары ретінде белгіленген.",
      "Отмечен в OpenStreetMap как руины укрепления в урочище Кызылташ.",
      "Mapped in OpenStreetMap as the ruins of a fort in the Kyzyltash tract."))
land("shevchenko-museum-fort-shevchenko", "museum", "node/7817864500",
     ("Тарас Шевченко мемориалдық мұражайы", "Мемориальный музей Тараса Шевченко", "Taras Shevchenko Memorial Museum"),
     ["музей Шевченко", "Шевченко мұражайы", "Shevchenko museum"],
     ("OpenStreetMap деректерінде мұражай ретінде белгіленген.",
      "Отмечен в OpenStreetMap как музей.", "Marked in OpenStreetMap as a museum."))
land("aktau-history-museum", "museum", "node/4533464225",
     ("Тарихи-өлкетану мұражайы (Ақтау)", "Историко-краеведческий музей (Актау)", "Museum of History and Local Lore (Aktau)"),
     ["краеведческий музей Актау", "Aktau local history museum", "Ақтау мұражайы"],
     ("OpenStreetMap деректерінде Ақтаудағы мұражай ретінде белгіленген.",
      "Отмечен в OpenStreetMap как музей в Актау.", "Marked in OpenStreetMap as a museum in Aktau."))
land("bozzhyra-viewpoint", "viewpoint", "node/5592826763",
     ("Бозжыра шолу алаңы", "Смотровая площадка Бозжыры", "Bozzhyra observation deck"),
     ["смотровая Бозжыра", "Bozjyra viewpoint"],
     ("OpenStreetMap деректерінде Бозжыраның шолу алаңы ретінде белгіленген.",
      "Отмечена в OpenStreetMap как смотровая площадка Бозжыры.",
      "Marked in OpenStreetMap as a Bozzhyra observation point."), key=True)
land("tuzbair-viewpoint", "viewpoint", "node/6861329787",
     ("Тұзбайыр шолу нүктесі", "Смотровая точка на Тузбаир", "Tuzbair viewpoint"),
     ["вид на Тузбаир", "смотровая Тузбаир"],
     ("OpenStreetMap деректерінде Тұзбайырға қарайтын шолу нүктесі ретінде белгіленген.",
      "Отмечена в OpenStreetMap как точка с видом на Тузбаир.",
      "Marked in OpenStreetMap as a point with a view of Tuzbair."))
land("kapamsay-viewpoint", "viewpoint", "node/6861329789",
     ("Қапамсай шатқалының шолу нүктесі", "Смотровая на каньон Капамсай", "Kapamsay canyon viewpoint"),
     ["Капамсай", "Kapamsay", "Қапамсай"],
     ("OpenStreetMap деректерінде Қапамсай шатқалына қарайтын шолу нүктесі ретінде белгіленген.",
      "Отмечена в OpenStreetMap как точка с видом на каньон Капамсай.",
      "Marked in OpenStreetMap as a viewpoint over the Kapamsay canyon."))

# ---------------------------------------------------------------- protected areas
land("ustyurt-reserve", "protected_area", "way/493654755",
     ("Үстірт мемлекеттік табиғи қорығы", "Устюртский государственный природный заповедник", "Ustyurt Nature Reserve"),
     ["Устюртский заповедник", "Үстірт қорығы", "Ustyurt reserve"],
     ("Маңғыстау облысындағы мемлекеттік табиғи қорық.",
      "Государственный природный заповедник в Мангистауской области.",
      "A state nature reserve in Mangystau Region."),
     wikidata="Q6680093", key=True)
land("karakiya-karakol-sanctuary", "protected_area", "way/577108131",
     ("Қарақия-Қаракөл қорықшасы", "Каракия-Каракольский природный заказник", "Karakiya-Karakol Sanctuary"),
     [], ("Қарақия ауданындағы мемлекеттік зоологиялық табиғи қорықша.",
          "Государственный зоологический природный заказник в Каракиянском районе.",
          "A state zoological nature sanctuary in Karakiya District."), wikidata="Q12574879")
land("kenderli-kayasan-zone", "protected_area", "way/577144567",
     ("Кендірлі-Қаясан мемлекеттік қорық аймағы", "Кендерли-Каясанская государственная заповедная зона",
      "Kenderly-Kayasan State Reserved Zone"), [],
     ("Маңғыстау облысындағы мемлекеттік қорық аймағы.", "Государственная заповедная зона в Мангистауской области.",
      "A state reserved zone in Mangystau Region."), wikidata="Q108783664")
land("aktau-buzachi-sanctuary", "protected_area", "relation/8765830",
     ("Ақтау-Бозашы қорықшасы", "Актау-Бузачинский природный заказник", "Aktau-Buzachi Sanctuary"), [],
     ("Түпқараған ауданындағы мемлекеттік зоологиялық қорықша.",
      "Государственный зоологический заказник в Тупкараганском районе.",
      "A state zoological sanctuary in Tupkaragan District."), wikidata="Q16433738")
