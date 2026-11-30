"""Sources cited by the enrichment (KB-ENRICH, retrieved 2026-11-30). `pages.json` fetches them into the
gitignored cache; `verify_quotes.py` checks every quoted basis against those copies."""

import json
import os

ACC = "2026-11-30"
CC_BY_SA = "CC BY-SA 4.0 (text summarized and translated; attribution via this link and its page history)"
FACTS = "facts cited with link"

# id -> source entry. Ids of Wikipedia/Wikivoyage entries equal their pages.json ids.
SOURCES: dict[str, dict] = {}


def src(sid, kind, url, title, publisher, license_=FACTS):
    SOURCES[sid] = {"kind": kind, "url": url, "title": title, "publisher": publisher, "license": license_,
                    "accessed_at": ACC}


def wiki(sid, lang, title, slug, revision, project="Wikipedia"):
    src(sid, "encyclopedia",
        f"https://{lang}.{project.lower()}.org/w/index.php?title={slug}&oldid={revision}",
        f"{title} ({lang}.{project.lower()}, revision {revision})", f"{project} contributors", CC_BY_SA)


# Wikipedia / Wikivoyage entries are generated from the fetch metadata (see wiki_revisions.json).
WIKI_PAGES = [
    "ru-beket", "ru-beket-mosque", "kk-beket-mosque", "ru-shopan", "kk-shopan", "ru-sherkala", "ru-torysh", "en-torysh",
    "ru-karaman", "ru-sultan", "ru-masat", "kk-masat", "kk-shakpak", "kk-bozzhyra", "kk-tuzbair", "ru-karagiye",
    "ru-ustyurt-reserve", "ru-ustyurt", "ru-region", "ru-aktau", "ru-aktau-voyage", "en-aktau-voyage", "ru-zhanaozen",
    "kk-zhanaozen", "ru-shetpe", "kk-shetpe", "ru-beyneu", "ru-fort-shevchenko", "ru-museum-shevchenko",
    "ru-tyub-karagan", "ru-karynzharyk", "kk-otpan",
]

def _wikimedia():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "wiki_revisions.json"), encoding="utf-8") as fh:
        pages = json.load(fh)
    for sid in WIKI_PAGES:
        page = pages[sid]
        host = page["url"].split("/")[2]
        project = "Wikivoyage" if "wikivoyage" in host else "Wikipedia"
        slug = page["url"].split("/wiki/", 1)[1]
        wiki(sid, host.split(".")[0], page["title"], slug, page["revision"], project)


_wikimedia()

# Cached page (pages.json id) that holds the quoted words, where it differs from the source id.
CACHE_PAGE = {
    "muftyat-etiquette": "muftyat-2023-adebi", "muftyat-etiquette-2": "muftyat-2023-adepteri",
    "lada-dchs-rain": "lada-drivers", "lada-dchs-storm": "lada-november-storm", "mchs-summer": "govkz-mchs-summer",
    "tourism-main": "govkz-tourism-main", "dchs": "emer-mangystau",
}

# ---------------------------------------------------------------- official bodies
src("muftyat-etiquette", "official",
    "https://www.muftyat.kz/kk/nasihat/zhuma-minberi/2023-06-30/42438-meshit-debi/",
    "Мешіт әдебі (30.06.2023)", "Qazaqstan Muslims Spiritual Administration (muftyat.kz)")
src("muftyat-etiquette-2", "official",
    "https://www.muftyat.kz/kk/articles/sermons/2023-09-08/42789-meshit-depteri/",
    "Мешіт әдептері (08.09.2023)", "Qazaqstan Muslims Spiritual Administration (muftyat.kz)")
src("ustirt-tariffs", "official",
    "https://ustirt.kz/ru/ustyurtskij-zapovednik/turisticheskie-marshruty-i-tarify",
    "Туристические маршруты и тарифы: тарифы на 2026 год", "Ustyurt State Nature Reserve")
src("ustirt-howto", "official",
    "https://ustirt.kz/ru/chasto-zadavaemye-voprosy/kak-dobratsya-po-turisticheskomu-marshrutu",
    "Как добраться по туристическому маршруту?", "Ustyurt State Nature Reserve")
src("mchs-summer", "official", "https://www.gov.kz/memleket/entities/emer/press/news/details/1017888?lang=ru",
    "МЧС предупреждает о правилах безопасности в летний период (16.06.2025)",
    "Ministry of Emergency Situations of Kazakhstan")

# ---------------------------------------------------------------- media
src("lada-fee-2026", "media",
    "https://www.lada.kz/in_details/156692-skolko-budut-platit-turisty-za-poseshchenie-bozzhyry-i-drugikh-mest-v-mangistau.html",
    "Сколько будут платить туристы за посещение Бозжыры и других мест в Мангистау (2026)", "Lada.kz")
src("lada-steppe", "media",
    "https://www.lada.kz/in_details/151740-sezon-vyezdov-na-prirodu-nachalsia-kakie-opasnosti-podsteregaiut-v-stepi-mangistau.html",
    "Сезон выездов на природу начался: какие опасности подстерегают в степи Мангистау (11.04.2026)", "Lada.kz")
src("lada-dchs-rain", "media",
    "https://www.lada.kz/aktau_news/society/160564-mangistauskikh-voditelei-predupredili-ob-opasnosti-na-dorogakh-10-noiabria.html",
    "Мангистауских водителей предупредили об опасности на дорогах 10 ноября (2026)", "Lada.kz")
src("lada-dchs-storm", "media",
    "https://www.lada.kz/aktau_news/society/160467-shtormovoi-noiabr-spasateli-napomnili-zhiteliam-mangistau-o-pravilakh-bezopasnosti.html",
    "Штормовой ноябрь: спасатели напомнили жителям Мангистау о правилах безопасности (2026)", "Lada.kz")
src("weproject-mosques", "media",
    "https://weproject.media/articles/detail/svyashchennye-podzemnye-mecheti-mangistau-marshrut-istoriya-i-pravila-poseshcheniya/",
    "Священные подземные мечети Мангистау: маршрут, история и правила посещения", "weproject.media")
src("kazpravda-airakty", "media",
    "https://kazpravda.kz/n/dolina-zamkov-i-urochishche-akmysh-kakie-sakralnye-mesta-stoit-posetit-v-mangistau",
    "Долина замков и урочище Акмыш: какие сакральные места стоит посетить в Мангистау", "Казахстанская правда")
src("orexca-airakty", "guide", "https://www.orexca.com/rus/kazakhstan/mangystau/airakty.htm",
    "Долина замков Айракты, Мангистау", "OrexCA.com")
