"""Records generated from OSM tags only: settlements, fuel, water, medical, emergency, police, lodging.

Texts are fixed templates (ru authored, kk/en machine translated) filled with tag values. Nothing about
current operation is claimed. Phone numbers in OSM are deliberately NOT copied (not an official source).
"""
import re

LANGS = ("kk", "ru", "en")

# mis-tagged or irrelevant for travellers (checked by hand against the extract)
EXCLUDE = {
    "way/1118646146",   # "Акимат" tagged amenity=hospital
    "way/327534093",    # Beket-Ata central mosque in Aktau: name collides with the shrine
    "node/3745026821",  # psychotherapy clinic
    "node/4756110023",  # AIDS centre
    "way/326732671",    # blood centre
    "way/335575388",    # TB dispensary
    "way/415491407",    # dermatology dispensary
    "node/5200194025",  # private doctor entry
}

TRANSLIT = {
    "а": "a", "ә": "a", "б": "b", "в": "v", "г": "g", "ғ": "g", "д": "d", "е": "e", "ё": "yo", "ж": "zh",
    "з": "z", "и": "i", "й": "y", "к": "k", "қ": "q", "л": "l", "м": "m", "н": "n", "ң": "ng", "о": "o",
    "ө": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ұ": "u", "ү": "u", "ф": "f", "х": "kh",
    "һ": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "shch", "ъ": "", "ы": "y", "і": "i", "ь": "", "э": "e",
    "ю": "yu", "я": "ya",
}


def translit(text):
    out = []
    for ch in text:
        low = ch.lower()
        if low in TRANSLIT:
            t = TRANSLIT[low]
            out.append(t.capitalize() if ch != low else t)
        else:
            out.append(ch)
    return "".join(out)


def has_cyrillic(text):
    return bool(re.search(r"[Ѐ-ӿ]", text))


def norm(name):
    return " ".join(re.findall(r"\w+", name.lower().replace("ё", "е")))


GENERIC = {"больница", "аурухана", "поликлиника", "амбулатория", "роддом", "клиника", "емхана", "hospital", "clinic",
           "полиция", "police", "азс", "агзс", "заправка", "fuel", "газ", "газовая заправка", "жанармай", "гостиница",
           "hotel", "кемпинг", "родник", "колодец", "бұлақ", "құдық", "spring", "well", "вода", "water", "аптека",
           "медицинский центр", "пожарная часть"}


def base_names(tags, fallback_keys=("name",)):
    """(names, meta) from OSM name tags; missing languages are copied / transliterated and marked."""
    raw = next((tags[k] for k in fallback_keys if tags.get(k)), None)
    have = {lang: tags.get(f"name:{lang}") for lang in LANGS}
    if raw is None:
        raw = have["ru"] or have["kk"] or have["en"]
    if raw is None:
        return None
    names, meta = {}, {}
    for lang in ("ru", "kk"):
        if have[lang]:
            names[lang], meta[lang] = have[lang], {"origin": "osm_tag", "status": "needs_review"}
        else:
            other = "kk" if lang == "ru" else "ru"
            names[lang] = have[other] or raw
            meta[lang] = {"origin": "osm_tag", "status": "needs_review"}
    if have["en"]:
        names["en"], meta["en"] = have["en"], {"origin": "osm_tag", "status": "needs_review"}
    elif has_cyrillic(names["ru"]):
        names["en"] = translit(names["ru"])
        meta["en"] = {"origin": "translit", "status": "machine_translated", "from": "ru"}
    else:
        names["en"], meta["en"] = names["ru"], {"origin": "osm_tag", "status": "needs_review"}
    return names, meta


def extra_aliases(tags, names):
    out = []
    for key in ("name", "name:kk", "name:ru", "name:en", "alt_name", "old_name", "alt_name:ru", "old_name:ru",
                "alt_name:en", "name:kk-Latn"):
        for part in (tags.get(key) or "").split(";"):
            part = part.strip()
            if len(part) >= 3 and norm(part) not in GENERIC and part not in names.values() and part not in out:
                out.append(part)
    return out


def label_meta(src_meta):
    """Meta of a generated label built from a type word plus an OSM name."""
    return {
        "kk": {"origin": "translated", "status": "machine_translated", "from": "ru"},
        "ru": {"origin": "authored", "status": "needs_review"},
        "en": {"origin": "translated", "status": "machine_translated", "from": "ru"},
    }


def F(kk, ru, en, confidence="medium", basis="stated", **extra):
    return {"text": {"kk": kk, "ru": ru, "en": en}, "source_ids": ["osm"], "basis": basis,
            "confidence": confidence, "as_of": "2026-11-27", **extra}


def oid(item):
    kind, num = item["ref"].split("/")
    return kind[0] + num


FUEL_TAGS = [("fuel:diesel", "дизель", "дизель", "diesel"), ("fuel:octane_80", "АИ-80", "АИ-80", "AI-80"),
             ("fuel:octane_92", "АИ-92", "АИ-92", "AI-92"), ("fuel:octane_95", "АИ-95", "АИ-95", "AI-95"),
             ("fuel:octane_98", "АИ-98", "АИ-98", "AI-98"), ("fuel:lpg", "сұйытылған газ (LPG)", "сжиженный газ (LPG)", "LPG"),
             ("fuel:cng", "сығылған газ (CNG)", "сжатый газ (CNG)", "CNG")]


def hours_field(value):
    if value.strip() == "24/7":
        return F("OpenStreetMap дерегі бойынша тәулік бойы жұмыс істейді (расталмаған).",
                 "По данным OpenStreetMap работает круглосуточно (не подтверждено).",
                 "According to OpenStreetMap it is open 24/7 (not verified).", "low")
    return F(f"OpenStreetMap дерегі бойынша жұмыс уақыты: {value} (расталмаған).",
             f"Часы работы по данным OpenStreetMap: {value} (не подтверждено).",
             f"Opening hours according to OpenStreetMap: {value} (not verified).", "low")


def settlement_kind(place):
    return {"city": ("қала", "город", "city"), "town": ("кент", "посёлок городского типа", "town"),
            "village": ("ауыл", "село", "village"), "hamlet": ("шағын елді мекен", "малый населённый пункт", "hamlet")}[place]


def settlements(items):
    out = []
    for it in items:
        if it["cat"] != "settlement":
            continue
        t = it["tags"]
        nm = base_names(t)
        if not nm:
            continue
        names, meta = nm
        kk, ru, en = settlement_kind(t["place"])
        pop_kk = pop_ru = pop_en = ""
        if t.get("population", "").isdigit():
            n = t["population"]
            pop_kk = f" OSM-дегі халық саны: {n} (жылы көрсетілмеген)."
            pop_ru = f" Население по OSM: {n} (год не указан)."
            pop_en = f" Population per OSM: {n} (year not stated)."
        out.append({"_ref": it["ref"], "type": "settlement", "names": names, "names_i18n": meta,
                    "aliases": extra_aliases(t, names), "_item": it, "_rank": {"city": 0, "town": 1, "village": 2, "hamlet": 3}[t["place"]],
                    "fields": {"description": F(f"Маңғыстау облысындағы елді мекен ({kk}).{pop_kk}",
                                                f"Населённый пункт в Мангистауской области ({ru}).{pop_ru}",
                                                f"A settlement in Mangystau Region ({en}).{pop_en}")}})
    return out


def records(items, exclude, taken, dist_m):
    items = [i for i in items if i["ref"] not in exclude]
    result = []
    used_ids = set()
    used_names = set(taken)

    def unique_id(base, item):
        base = re.sub(r"[^a-z0-9]+", "-", base.lower()).strip("-") or "place"
        cand = base
        if cand in used_ids:
            cand = f"{base}-{oid(item)}"
        used_ids.add(cand)
        return cand

    # ---- settlements (bigger places win duplicate names)
    towns = []
    for rec in sorted(settlements(items), key=lambda r: (r["_rank"], r["_ref"])):
        item = rec.pop("_item")
        rec.pop("_rank")
        rec["aliases"] = [a for a in rec["aliases"] if norm(a) not in used_names]
        if any(norm(n) in taken for n in rec["names"].values()) or "база отдыха" in rec["names"]["ru"]:
            continue
        labels = {norm(n) for n in [*rec["names"].values(), *rec["aliases"]]}
        if any(labels & {norm(n) for n in other.values()} and
               dist_m(item["lon"], item["lat"], o["lon"], o["lat"]) <= 25000 for _, other, o in towns):
            continue
        if any(norm(other["ru"]) == norm(rec["names"]["ru"]) and
               dist_m(item["lon"], item["lat"], o["lon"], o["lat"]) <= 25000 for _, other, o in towns):
            continue
        rec["id"] = unique_id("np-" + translit(rec["names"]["ru"]), item)
        used_names.update(norm(n) for n in rec["names"].values())
        towns.append((rec["id"], rec["names"], item))
        result.append(rec)

    def near(item, limit_m=30000):
        best = None
        for tid, names, t in towns:
            d = dist_m(item["lon"], item["lat"], t["lon"], t["lat"])
            if best is None or (d, tid) < (best[0], best[1]):
                best = (d, tid, names)
        return best if best and best[0] <= limit_m else None

    counters = {}

    def label(prefix, proper, item):
        """'<type word> «name» (near X) #n' -- unique, never a bare generic word."""
        n = near(item)
        if proper and norm(proper["ru"]) in GENERIC:
            proper = None
        names = {}
        for lang, i in (("kk", 0), ("ru", 1), ("en", 2)):
            text = prefix[i]
            if proper:
                quoted = f"«{proper[lang]}»" if lang != "en" else f"“{proper[lang]}”"
                text = f"{text} {quoted}"
            if n:
                text += f" ({n[2][lang]} маңы)" if lang == "kk" else (f" (около {n[2][lang]})" if lang == "ru" else f" (near {n[2][lang]})")
            elif not proper:
                text += f" ({item['lat']:.3f}, {item['lon']:.3f})"
            names[lang] = text
        key = names["ru"]
        counters[key] = counters.get(key, 0) + 1
        if counters[key] > 1:
            names = {k: f"{v} №{counters[key]}" for k, v in names.items()}
        return names, (n[1] if n else None)

    def add(item, ptype, idprefix, names, near_id, fields, aliases=()):
        rec = {"_ref": item["ref"], "id": unique_id(f"{idprefix}-{oid(item)}", item), "type": ptype, "names": names,
               "names_i18n": label_meta(None), "aliases": [a for a in aliases if norm(a) not in used_names],
               "fields": fields}
        used_names.update(norm(a) for a in rec["aliases"])
        if near_id:
            rec["near_place_id"] = near_id
        result.append(rec)

    for it in sorted(items, key=lambda i: i["ref"]):
        cat, t = it["cat"], it["tags"]
        if t.get("access") in ("private", "no"):
            continue
        if cat == "fuel":
            brand = {}
            for lang in LANGS:
                v = t.get(f"brand:{lang}") or t.get("brand") or t.get(f"name:{lang}") or t.get("name")
                brand[lang] = v
            if not brand["ru"] or norm(brand["ru"]) in ("азс", "агзс", "заправка", "fuel", "газ", "газовая заправка"):
                brand = None
            names, near_id = label(("Жанармай бекеті", "АЗС", "Fuel station"), brand, it)
            fields = {"description": F(
                "OpenStreetMap картасында белгіленген жанармай құю бекеті (деректер 27.11.2026). Қазір жұмыс істеп тұрғаны және жанармайдың бар-жоғы расталмаған.",
                "Заправочная станция, отмеченная в OpenStreetMap (данные на 27.11.2026). Работает ли она сейчас и есть ли топливо, не подтверждено.",
                "A fuel station mapped in OpenStreetMap (data of 27.11.2026). Whether it is open now and has fuel is not verified.")}
            yes = [x for x in FUEL_TAGS if t.get(x[0]) == "yes"]
            no = [x for x in FUEL_TAGS if t.get(x[0]) == "no"]
            if yes:
                tail = {i: (", ".join(x[i] for x in no)) for i in (1, 2, 3)}
                fields["fuel"] = F(
                    f"OpenStreetMap тегтері бойынша: {', '.join(x[1] for x in yes)}." + (f" Жоқ деп белгіленгені: {tail[1]}." if no else "") + " Қазіргі бар-жоғы расталмаған.",
                    f"По тегам OpenStreetMap: {', '.join(x[2] for x in yes)}." + (f" Отмечено как отсутствующее: {tail[2]}." if no else "") + " Наличие сейчас не подтверждено.",
                    f"Per OpenStreetMap tags: {', '.join(x[3] for x in yes)}." + (f" Marked as not sold: {tail[3]}." if no else "") + " Current availability is not verified.",
                    "low")
            if t.get("opening_hours"):
                fields["hours"] = hours_field(t["opening_hours"])
            add(it, "fuel_station", "fuel", names, near_id, fields)

        elif cat == "water":
            if t.get("drinking_water") == "no" or t.get("man_made") == "water_tap" and "charge" in t.get("name", ""):
                continue
            nm = base_names(t)
            proper = nm[0] if nm else None
            if t.get("natural") == "spring":
                kind = ("Бұлақ", "Родник", "Spring")
            elif t.get("man_made") == "water_well":
                kind = ("Құдық / ұңғыма", "Колодец / скважина", "Well")
            else:
                kind = ("Су алу нүктесі", "Точка питьевой воды", "Drinking water point")
            names, near_id = label(kind, proper, it)
            yes_kk = yes_ru = yes_en = ""
            if t.get("drinking_water") == "yes" or t.get("amenity") == "drinking_water":
                yes_kk, yes_ru, yes_en = (" OSM-де ауыз су ретінде белгіленген.", " В OSM отмечено как питьевая вода.",
                                          " OSM marks it as drinking water.")
            fields = {"water": F(
                f"OpenStreetMap-те су көзі белгіленген.{yes_kk} Судың қазір бар-жоғы және ішуге жарамдылығы расталмаған — өзіңізбен су қорын алыңыз.",
                f"В OpenStreetMap отмечен источник воды.{yes_ru} Наличие воды сейчас и пригодность для питья не подтверждены — берите запас с собой.",
                f"A water source is mapped in OpenStreetMap.{yes_en} Current availability and drinking quality are not verified — carry your own supply.",
                "low")}
            add(it, "water_source", "water", names, near_id, fields)

        elif cat == "medical":
            lower = " ".join(v for k, v in t.items() if k.startswith("name")).lower()
            if t.get("healthcare") == "laboratory" or any(w in lower for w in ("invivo", "invitro", "инвитро", "инвиво")):
                continue
            if t.get("amenity") not in ("hospital", "clinic"):
                continue
            nm = base_names(t)
            if not nm:
                continue
            hosp = t["amenity"] == "hospital"
            kind = ("Аурухана", "Больница", "Hospital") if hosp else ("Емхана / клиника", "Клиника", "Clinic")
            names, near_id = label(kind, nm[0], it)
            fields = {"medical": F(
                f"OpenStreetMap-те {'аурухана' if hosp else 'емхана (клиника)'} ретінде белгіленген. Қызмет түрлері, жедел жәрдем қабылдауы және жұмыс уақыты расталмаған. Шұғыл жағдайда жедел қызметке хабарласыңыз.",
                f"В OpenStreetMap отмечено как {'больница' if hosp else 'клиника'}. Профиль, приём экстренных пациентов и режим работы не подтверждены. В экстренной ситуации обращайтесь в экстренные службы.",
                f"Mapped in OpenStreetMap as a {'hospital' if hosp else 'clinic'}. Services, emergency admission and operating hours are not verified. In an emergency contact the emergency services.",
                "low")}
            if t.get("opening_hours"):
                fields["hours"] = hours_field(t["opening_hours"])
            add(it, "medical_facility", "med", names, near_id, fields, aliases=extra_aliases(t, names))

        elif cat == "emergency" and t.get("amenity") == "fire_station":
            nm = base_names(t)
            names, near_id = label(("Өрт сөндіру бөлімі", "Пожарная часть", "Fire station"), nm[0] if nm else None, it)
            add(it, "emergency_service", "fire", names, near_id, {"description": F(
                "OpenStreetMap-те өрт сөндіру бөлімі ретінде белгіленген. Байланыс нөмірлері білім қорында расталмаған.",
                "Отмечена в OpenStreetMap как пожарная часть. Подтверждённых контактов этого подразделения в базе нет.",
                "Mapped in OpenStreetMap as a fire station. The knowledge base has no verified contacts for this unit.")})

        elif cat == "police":
            nm = base_names(t)
            if not nm or norm(nm[0]["ru"]) in ("checkpoint", "суд", "polisia") or "ЦОН" in nm[0]["ru"]:
                continue
            names, near_id = label(("Полиция", "Полиция", "Police"), nm[0], it)
            add(it, "police", "police", names, near_id, {"description": F(
                "OpenStreetMap-те полиция нысаны ретінде белгіленген.",
                "Отмечено в OpenStreetMap как объект полиции.",
                "Mapped in OpenStreetMap as a police facility.", "low")})

        elif cat == "accommodation":
            nm = base_names(t)
            if not nm:
                continue
            camp = t.get("tourism") == "camp_site"
            kind = ("Кемпинг", "Кемпинг", "Campsite") if camp else ("Қонақүй", "Гостиница", "Hotel")
            names, near_id = label(kind, nm[0], it)
            fields = {"description": F(
                f"OpenStreetMap-те {'кемпинг' if camp else 'түнейтін орын'} ретінде белгіленген. Жұмыс істеп тұрғаны расталмаған.",
                f"Отмечено в OpenStreetMap как {'кемпинг' if camp else 'место размещения'}. Работает ли сейчас, не подтверждено.",
                f"Mapped in OpenStreetMap as a {'campsite' if camp else 'place to stay'}. Whether it operates now is not verified.",
                "low")}
            if t.get("opening_hours"):
                fields["hours"] = hours_field(t["opening_hours"])
            add(it, "accommodation", "stay", names, near_id, fields)

    return result


# settlements on the main routes, flagged as key places (matched against the Russian OSM name)
KEY_SETTLEMENTS = {"Актау", "город Жанаозен", "Жанаозен", "Шетпе", "Бейнеу", "Форт-Шевченко", "Курык"}
