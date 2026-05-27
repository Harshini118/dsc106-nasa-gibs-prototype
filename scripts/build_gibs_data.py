from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from urllib.request import urlopen
import xml.etree.ElementTree as ET


SOURCE_URL = (
    "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi"
    "?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetCapabilities"
)
NS = {"w": "http://www.opengis.net/wms"}
DATE_RE = re.compile(r"(19|20)\d{2}(?:-\d{2}-\d{2})?(?:T[0-9:]+Z)?")


SYSTEM_RULES = [
    ("Hazards", ["fire", "thermal anomal", "flood", "drought", "cyclone", "volcano", "landslide", "lightning", "dust", "particulate"]),
    ("Cryosphere", ["snow", "sea ice", "ice surface", "frozen", "freeze", "thaw", "glacier"]),
    ("Land & Hydrology", ["soil", "land surface", "land cover", "terrain", "elevation", "precipitation", "evaporation", "surface water", "water extent"]),
    ("Atmosphere", ["aerosol", "cloud", "ozone", "dioxide", "monoxide", "methane", "oxide", "humidity", "water vapor", "formaldehyde", "nitric", "nitrous"]),
    ("Ocean", ["sea surface", "sea ice", "sea ocean", "salinity", "currents", "chlorophyll", "water bodies", "absolute dynamic topography", "height anomalies"]),
    ("Biosphere", ["vegetation", "canopy", "forest", "fpar", "leaf", "photosynthesis", "productivity", "richness", "mammal", "amphibian", "mangrove", "ecosystem"]),
    ("Human Systems", ["population", "settlement", "urban", "migration", "built-up", "footprint", "dams", "reservoirs", "power plants", "impervious"]),
    ("Energy & Radiation", ["radiation", "radiative", "flux", "albedo", "reflectance", "temperature", "brightness", "outgoing", "toa", "dhr"]),
    ("Reference & Imagery", ["blue marble", "reference map", "radiance", "track", "lines", "geostationary", "corrected reflectance", "night", "lidar", "sar", "sigma0"]),
]


def text(node: ET.Element, path: str) -> str:
    return (node.findtext(path, default="", namespaces=NS) or "").strip()


def clean_label(value: str) -> str:
    return re.sub(r"\s+", " ", value.replace("_", " ")).strip()


def classify_system(category: str, layer_name: str, title: str) -> str:
    haystack = f"{category} {layer_name} {title}".lower().replace("_", " ")
    for system, patterns in SYSTEM_RULES:
        if any(pattern in haystack for pattern in patterns):
            return system
    return "Other"


def cadence_from_dimension(dim_text: str) -> str:
    if not dim_text:
        return "Static"
    value = dim_text.upper()
    if "PT" in value:
        return "Sub-daily"
    if "P1D" in value:
        return "Daily"
    if "P8D" in value or "P16D" in value or "P1W" in value:
        return "Composite"
    if "P1M" in value:
        return "Monthly"
    if "P1Y" in value or "P12M" in value:
        return "Annual"
    return "Time-enabled"


def time_summary(layer: ET.Element) -> dict:
    dimension = None
    for candidate in layer.findall("w:Dimension", NS):
        if candidate.attrib.get("name") == "time":
            dimension = candidate
            break

    if dimension is None:
        return {
            "hasTime": False,
            "defaultTime": None,
            "startYear": None,
            "endYear": None,
            "yearsActive": 0,
            "cadence": "Static",
            "intervalCount": 0,
        }

    dim_text = (dimension.text or "").strip()
    dates = DATE_RE.findall(dim_text)
    full_dates = re.findall(r"(?:19|20)\d{2}(?:-\d{2}-\d{2})?(?:T[0-9:]+Z)?", dim_text)
    years = [int(d[:4]) for d in full_dates]
    start_year = min(years) if years else None
    end_year = max(years) if years else None
    years_active = (end_year - start_year + 1) if start_year and end_year else 0

    return {
        "hasTime": True,
        "defaultTime": dimension.attrib.get("default"),
        "startYear": start_year,
        "endYear": end_year,
        "yearsActive": years_active,
        "cadence": cadence_from_dimension(dim_text),
        "intervalCount": len([part for part in dim_text.split(",") if part.strip()]),
    }


def complexity_score(layer_name: str, style_count: int, interval_count: int, years_active: int, has_time: bool) -> int:
    token_count = len([part for part in re.split(r"[_\s-]+", layer_name) if part])
    time_weight = 4 if has_time else 0
    interval_weight = min(interval_count, 18)
    years_weight = min(years_active // 5, 12)
    return token_count + style_count + time_weight + interval_weight + years_weight


def collect_layers(root: ET.Element) -> list[dict]:
    capability_layer = root.find("./w:Capability/w:Layer", NS)
    if capability_layer is None:
        return []

    rows: list[dict] = []

    def walk(node: ET.Element, category: str | None = None) -> None:
        children = node.findall("./w:Layer", NS)
        node_name = text(node, "w:Name")
        node_title = text(node, "w:Title")
        next_category = category

        if category is None and node is not capability_layer:
            next_category = clean_label(node_title or node_name)

        if children:
            for child in children:
                walk(child, next_category)
            return

        if not node_name or node_name == "NASA_GIBS_EPSG4326_best":
            return

        title = text(node, "w:Title") or node_name
        abstract = text(node, "w:Abstract")
        styles = [text(style, "w:Name") for style in node.findall("w:Style", NS)]
        timing = time_summary(node)
        system = classify_system(next_category or "Other", node_name, title)
        name_length = len(node_name)
        token_count = len([part for part in re.split(r"[_\s-]+", node_name) if part])

        rows.append(
            {
                "id": node_name,
                "title": title,
                "displayTitle": clean_label(title),
                "category": next_category or "Other",
                "system": system,
                "abstract": abstract[:280],
                "nameLength": name_length,
                "tokenCount": token_count,
                "styleCount": len([style for style in styles if style]),
                "complexity": complexity_score(
                    node_name,
                    len([style for style in styles if style]),
                    timing["intervalCount"],
                    timing["yearsActive"],
                    timing["hasTime"],
                ),
                **timing,
            }
        )

    for top_level in capability_layer.findall("./w:Layer", NS):
        walk(top_level)

    return sorted(rows, key=lambda row: (row["category"], row["id"]))


def main() -> None:
    with urlopen(SOURCE_URL, timeout=45) as response:
        raw_xml = response.read()

    root = ET.fromstring(raw_xml)
    title = text(root, "./w:Service/w:Title")
    abstract = text(root, "./w:Service/w:Abstract")
    layers = collect_layers(root)

    output = {
        "source": {
            "title": title,
            "abstract": abstract,
            "endpoint": SOURCE_URL,
            "retrievedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "layerCount": len(layers),
        },
        "layers": layers,
    }

    with open("data/gibs-layers.json", "w", encoding="utf-8") as handle:
        json.dump(output, handle, indent=2)
        handle.write("\n")

    print(f"Wrote {len(layers)} GIBS leaf layers to data/gibs-layers.json")


if __name__ == "__main__":
    main()
