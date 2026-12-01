"""Facts verified on 2026-11-29 from live pages (official gov.kz, MFA, news). Appends to curated.PLACES.

whc.unesco.org answered HTTP 403 to automated fetches on 2026-11-29 afternoon and on 2026-11-30. Pages saved earlier
on 2026-11-29 (decision 9174, list 1760, Tentative List 6571, State Party page; hashes in data/manifests/kb.json)
are the first-party evidence. The wording "with the exception of component part M-1 (Beket-Ata)" is the
recommendation of the ICOMOS advisory evaluation (whc.unesco.org/document/227358); the Committee decision
48 COM 8B.20 inscribed all five component parts on criteria (ii) and (iii).
"""
from curated import SOURCES, PLACES, T, F, P

ACC = "2026-11-29"


def src(sid, kind, url, title, publisher, license_="facts cited with link"):
    SOURCES[sid] = {"kind": kind, "url": url, "title": title, "publisher": publisher, "license": license_,
                    "accessed_at": ACC}


src("mfa-unesco", "official", "https://www.gov.kz/memleket/entities/mfa/press/news/details/1263660?lang=en",
    "MFA press release on the UNESCO inscription, 25 July 2026", "Ministry of Foreign Affairs of Kazakhstan")
src("dchs", "official", "https://www.gov.kz/memleket/entities/emer-mangystau?lang=ru",
    "ДЧС Мангистауской области: контакты", "Department of Emergency Situations of Mangystau Region")
src("tourism", "official", "https://www.gov.kz/memleket/entities/mangystau-tourism/Contacts?lang=ru",
    "Управление туризма Мангистауской области: контакты", "Department of Tourism of Mangystau Region")
src("tourism-main", "official", "https://www.gov.kz/memleket/entities/mangystau-tourism?lang=ru",
    "Управление туризма Мангистауской области: главная страница (экстренные номера)",
    "Department of Tourism of Mangystau Region")
src("reserve-profile", "official",
    "https://www.gov.kz/memleket/entities/ecogeo/press/news/details/1249837?lang=ru",
    "Устюртский государственный природный заповедник (29.06.2026)",
    "Ministry of Ecology and Natural Resources of Kazakhstan")
src("lada-season", "media",
    "https://www.lada.kz/aktau_news/ecology/160335-v-zapovednike-ustiurt-zavershilsia-turisticheskii-sezon-za-poseshchenie-grozit-shtraf.html",
    "В заповеднике «Устюрт» завершился туристический сезон (04.11.2026)", "Lada.kz")
src("lada-karynzharyk", "media",
    "https://www.lada.kz/aktau_news/ecology/154225-zhiteliam-mangistau-zapretili-spusk-na-solonchak-vo-vpadine-karynzharyk.html",
    "Жителям Мангистау запретили спуск на солончак во впадине Карынжарык (12.06.2026)", "Lada.kz")
src("24kz-visitor-center", "media", "https://24.kz/ru/news/social/764257",
    "Современный визит-центр открылся в урочище Бозжыра (20.04.2026)", "24KZ")
src("unesco-tentative-6571", "unesco", "https://whc.unesco.org/en/tentativelists/6571/",
    "Tentative List: Ustyurt: Landscapes and Aran Hunting Traps (ref. 6571), submitted 25/08/2021",
    "UNESCO World Heritage Centre")
src("caspianpost-ustyurt", "media",
    "https://caspianpost.com/culture/kazakhstan-submits-dossier-for-ustyurt-s-unesco-nomination",
    "Kazakhstan Submits Dossier for Ustyurt's UNESCO Nomination (24.09.2025)", "Caspian Post")
SOURCES["caspianpost-ustyurt"]["accessed_at"] = "2026-11-30"


by_id = {p["id"]: p for p in PLACES}

# ---- UNESCO series: MFA confirmation and date
series = by_id["rock-mosques-unesco-series"]
NOTE = ("Checked 2026-11-30: the ICOMOS advisory evaluation (https://whc.unesco.org/document/227358) recommended "
        "inscription WITHOUT component M-1 Beket-Ata, on criterion (iii) only. The adopted Committee decision 48 COM "
        "8B.20 (page saved from whc.unesco.org) inscribes the property on criteria (ii) and (iii) and names all five "
        "components incl. Beket-Ata; list page 1760 and the MFA release agree. whc.unesco.org returned 403 on "
        "2026-11-30. User may re-open the decision page in a browser to confirm.")
her = series["fields"]["heritage"]
series["fields"]["heritage"] = {**her, "notes": NOTE, "source_ids": ["unesco-decision", "unesco-list", "mfa-unesco"],
    "text": T(
        her["text"]["kk"] + " ҚР Сыртқы істер министрлігінің хабарламасы бойынша шешім 2026 жылғы 25 шілдеде Пусанда қабылданды.",
        her["text"]["ru"] + " По сообщению МИД РК, решение принято 25 июля 2026 года в Пусане.",
        her["text"]["en"] + " According to Kazakhstan's Foreign Ministry, the decision was taken in Busan on 25 July 2026.")}
series["extra_sources"].append("mfa-unesco")
beket = by_id["beket-ata"]
beket["extra_sources"].append("mfa-unesco")
beket["fields"]["heritage"] = {**beket["fields"]["heritage"], "notes": NOTE,
                               "source_ids": ["unesco-decision", "unesco-list", "mfa-unesco"]}

# ---- Ustyurt reserve and Karynzharyk (media reports quoting the reserve: never `rules`)
reserve = by_id["ustyurt-reserve"]["fields"]
reserve["permit"] = F(T(
    "Lada.kz басылымының 04.11.2026 хабарлауынша (қорық мәліметіне сүйене отырып), қорық аумағында тиісті рұқсатсыз болу үшін әкімшілік жауапкершілік көзделген. Келер алдында рұқсат тәртібін қорықтың өзінен нақтылаңыз.",
    "По сообщению Lada.kz от 04.11.2026 (со ссылкой на заповедник), за нахождение на территории заповедника без соответствующего разрешения предусмотрена административная ответственность. Перед поездкой уточните порядок получения разрешения в самом заповеднике.",
    "According to Lada.kz of 04.11.2026 (citing the reserve), being on the reserve's territory without the required permit carries administrative liability. Check the permit procedure with the reserve before travelling."),
    ("lada-season",), confidence="medium", as_of="2026-11-04", notes="Media source; no official rules page found.")
reserve["status"] = F(T(
    "Lada.kz басылымының 04.11.2026 хабарлауынша, туристік маршруттар маусымдық: 1 наурыздан 1 қарашаға дейін жұмыс істейді, маршруттар жабық кезде келуге рұқсат берілмейді. Келесі маусым 2027 жылғы 1 наурыздан басталады.",
    "По сообщению Lada.kz от 04.11.2026, туристические маршруты заповедника работают сезонно — с 1 марта по 1 ноября; пока маршруты закрыты, разрешения на посещение не выдаются. Следующий сезон — с 1 марта 2027 года.",
    "According to Lada.kz of 04.11.2026, the reserve's tourist routes are seasonal, open from 1 March to 1 November; while they are closed no visit permits are issued. The next season starts on 1 March 2027."),
    ("lada-season",), confidence="medium", as_of="2026-11-04")
reserve["access"] = F(T(
    "Қорықтың әкімшілік ғимараты Жаңаөзен қаласында орналасқан.",
    "Административное здание заповедника расположено в городе Жанаозен.",
    "The reserve's administration building is in the town of Zhanaozen."),
    ("reserve-profile",), confidence="high", as_of="2026-06-29")

P("karynzharyk", "natural_landmark", "node/7944295885",
  ("Қарынжарық ойпаты", "Впадина Карынжарык", "Karynzharyk Depression"),
  ["Карынжарык", "Карынжарық", "Қарынжарық", "Karynzharyk", "Qarynzharyq"], key=True,
  sources=("reserve-profile", "lada-karynzharyk"), fields={
      "description": F(T(
          "Ойпаттың шығыс бөлігі (Кендірлі соры) Үстірт мемлекеттік табиғи қорығының аумағына кіреді. Бұл жазбаның координатасы — OpenStreetMap-тағы шолу нүктесі.",
          "Восточная часть впадины Карынжарык (Кендерли-сор) входит в территорию Устюртского государственного природного заповедника. Координата записи — смотровая точка из OpenStreetMap.",
          "The eastern part of the Karynzharyk depression (Kenderli sor) belongs to the Ustyurt State Nature Reserve. The coordinate of this record is a viewpoint mapped in OpenStreetMap."),
          ("reserve-profile", "osm"), confidence="high"),
      "safety": F(T(
          "Lada.kz басылымының 12.06.2026 хабарлауынша (қорық мәліметіне сүйене отырып), Қарынжарық ойпатындағы сорға түсуге қатаң тыйым салынған; оны тек арнайы шолу алаңдарынан, төмен түспей тамашалауға болады. Бұзушыларға айыппұл салынуы мүмкін. Бекітілген тізімдегі бұқаралық ақпарат құралдары мен тревел-блогерлерге ерекшелік жасалған.",
          "По сообщению Lada.kz от 12.06.2026 (со ссылкой на заповедник), спуск на солончак во впадине Карынжарык строго запрещён; его можно осматривать только со специально отведённых смотровых площадок, без спуска. Нарушителям грозят штрафы. Исключение — СМИ и тревел-блогеры из утверждённого списка.",
          "According to Lada.kz of 12.06.2026 (citing the reserve), descending to the salt flat in the Karynzharyk depression is strictly forbidden; it may only be viewed from designated viewing platforms without going down. Violators may be fined. Media and travel bloggers on an approved list are the exception."),
          ("lada-karynzharyk",), confidence="medium", as_of="2026-06-12", notes="Media source; no legal act cited."),
  })

bozzhyra = by_id["bozzhyra"]
bozzhyra["extra_sources"].append("24kz-visitor-center")
bozzhyra["fields"]["access"] = F(T(
    "24KZ телеарнасының 20.04.2026 хабарлауынша, шатқал Ақтаудан шамамен 300 км қашықтықта.",
    "По сообщению телеканала 24KZ от 20.04.2026, урочище находится примерно в 300 км от Актау.",
    "According to the 24KZ channel (20.04.2026), the tract is about 300 km from Aktau."),
    ("24kz-visitor-center",), confidence="medium", as_of="2026-04-20")
bozzhyra["fields"]["status"] = F(T(
    "24KZ телеарнасының 20.04.2026 хабарлауынша, Бозжыраға апаратын жол бойында, шатқалдан шамамен 17 км жерде визит-орталық ашылды; ол тәулігіне 60 адамға дейін қабылдауға есептелген. Қазіргі жұмысы расталмаған.",
    "По сообщению телеканала 24KZ от 20.04.2026, вдоль дороги к Бозжыре, примерно в 17 км от урочища, открылся визит-центр, рассчитанный на приём до 60 человек в сутки. Работает ли он сейчас, не подтверждено.",
    "According to the 24KZ channel (20.04.2026), a visitor centre opened beside the road to Bozzhyra, about 17 km from the tract, designed for up to 60 people a day. Whether it is operating now is not verified."),
    ("24kz-visitor-center",), confidence="medium", as_of="2026-04-20")

# ---- Tentative List (NOT inscribed): Ustyurt
ustyurt = by_id["ustyurt-plateau"]
ustyurt["extra_sources"].extend(["unesco-tentative-6571", "caspianpost-ustyurt"])
ustyurt["unesco"] = {"status": "tentative_list", "property": "Ustyurt: Landscapes and Aran Hunting Traps",
                     "ref": "6571", "year": 2021, "decision": None,
                     "url": "https://whc.unesco.org/en/tentativelists/6571/"}
ustyurt["fields"]["heritage"] = F(T(
    "ЮНЕСКО-ның Дүниежүзілік мұра тізіміне ЕНГІЗІЛМЕГЕН. «Үстірт: ландшафттар және аран аңшылық тұзақтары» (№ 6571) нысаны алдын ала тізімде тұр (өтінім 25.08.2021 берілген). Caspian Post басылымының хабарлауынша, 2025 жылғы қыркүйекте Қазақстан номинациялық құжаттарды алдын ала бағалауға ұсынды. Номинация ұсыну нысанның тізімге енгізілгенін білдірмейді.",
    "НЕ внесён в Список всемирного наследия ЮНЕСКО. Объект «Устюрт: ландшафты и охотничьи ловушки-араны» (№ 6571) находится в Предварительном списке (подан 25.08.2021). По сообщению Caspian Post, в сентябре 2025 года Казахстан представил номинационное досье на предварительную оценку. Подача номинации не означает включение в Список.",
    "NOT inscribed on the UNESCO World Heritage List. “Ustyurt: Landscapes and Aran Hunting Traps” (No. 6571) is on the Tentative List (submitted 25/08/2021). According to Caspian Post, in September 2025 Kazakhstan presented a nomination dossier for preliminary assessment. Submitting a nomination does not mean inscription."),
    ("unesco-tentative-6571", "caspianpost-ustyurt"), confidence="medium", as_of=ACC,
    notes="Tentative List entry and State Party page (7 inscribed, Ustyurt under Tentative List) saved from whc.unesco.org "
          "2026-11-29; 403 on 2026-11-30. The nomination step rests on media only. Current nomination stage unknown.")


# ---- official organisations
def org(pid, names, aliases, sources, fields):
    P(pid, "organization", None, names, aliases, key=True, sources=sources, fields=fields)


org("dchs-mangystau",
    ("Маңғыстау облысының Төтенше жағдайлар департаменті", "ДЧС Мангистауской области",
     "Mangystau Region Department of Emergency Situations"),
    ["ДЧС", "ДЧС Мангистау", "МЧС Мангистау", "спасатели", "служба спасения", "құтқарушылар",
     "төтенше жағдайлар департаменті", "ТЖД", "экстренные службы", "жедел қызметтер", "rescue service",
     "emergency services", "DChS", "DChS Mangystau", "DES Mangystau", "Emergency Situations Department",
     "Department of Emergency Situations"],
    ("dchs", "tourism-main"), {
        "contacts": F(T(
            "Шұғыл жағдайда: 112 (бірыңғай кезекші-диспетчерлік қызмет), өрт кезінде 101. Дағдарыс жағдайларын басқару: 112; +7 (7292) 701701; 31-90-99; 31-90-00. Қабылдау бөлмесі: +7 (7292) 426844. Туризм басқармасының бетінде: 102 — полиция, 103 — жедел жәрдем, 104 — газ қызметі. Мекенжайы: Ақтау қ., 24-шағын аудан, 6-ғимарат.",
            "В экстренной ситуации: 112 (единая дежурно-диспетчерская служба), при пожаре 101. Управление в кризисных ситуациях: 112; +7 (7292) 701701; 31-90-99; 31-90-00. Приёмная ДЧС: +7 (7292) 426844. По странице Управления туризма: 102 — полиция, 103 — скорая помощь, 104 — газовая служба. Адрес: г. Актау, 24 микрорайон, здание № 6.",
            "In an emergency: 112 (single duty dispatch service), 101 for fire. Crisis management centre: 112; +7 (7292) 701701; 31-90-99; 31-90-00. Department reception: +7 (7292) 426844. Per the Tourism Department page: 102 police, 103 ambulance, 104 gas service. Address: building 6, microdistrict 24, Aktau."),
            ("dchs", "tourism-main"), confidence="high", as_of=ACC),
    })

org("tourism-department-mangystau",
    ("Маңғыстау облысының Туризм басқармасы", "Управление туризма Мангистауской области",
     "Department of Tourism of Mangystau Region"),
    ["управление туризма", "туризм басқармасы", "tourism department", "tourism office"],
    ("tourism",), {
        "contacts": F(T(
            "Мекенжайы: 130000, Маңғыстау облысы, 14-шағын аудан, 1-ғимарат. Кеңсе телефоны: 8 (7292) 46-25-50 (ішкі 1042). Электрондық пошта: tourism@mangystau.gov.kz. Бұл шұғыл қызмет емес.",
            "Адрес: 130000, Мангистауская область, 14 мкр, здание 1. Телефон канцелярии: 8 (7292) 46-25-50 (вн. 1042). Почта: tourism@mangystau.gov.kz. Это не экстренная служба.",
            "Address: building 1, microdistrict 14, Mangystau Region, 130000. Office phone: 8 (7292) 46-25-50 (ext. 1042). E-mail: tourism@mangystau.gov.kz. This is not an emergency service."),
            ("tourism",), confidence="high", as_of=ACC),
    })
