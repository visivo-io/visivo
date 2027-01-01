import gzip
import json
import os

import duckdb
import pytest
from pydantic import TypeAdapter, ValidationError

from visivo.agent.data_tools import FORBIDDEN_FUNCTIONS
from visivo.models.sources.fields import SourceField
from visivo.models.sources.file_formats import FILE_FORMATS
from visivo.models.sources.file_source import FileFormatName, FileSource

ROWS = "(SELECT * FROM (VALUES (1, 'West'), (2, 'East')) t(id, region))"
POINT = "(SELECT 1 AS id, ST_Point(1, 2) AS geom)"

COPY_OPTIONS = {
    "data.csv": (None, "FORMAT csv, HEADER"),
    "data.tsv": (None, "FORMAT csv, HEADER, DELIMITER '\t'"),
    "data.csv.gz": (None, "FORMAT csv, HEADER, COMPRESSION gzip"),
    "data.tsv.zst": (None, "FORMAT csv, HEADER, DELIMITER '\t', COMPRESSION zstd"),
    "data.parquet": (None, "FORMAT parquet"),
    "data.json": (None, "FORMAT json, ARRAY true"),
    "data.ndjson": (None, "FORMAT json"),
    "data.jsonl.gz": (None, "FORMAT json, COMPRESSION gzip"),
    "data.xlsx": ("excel", "FORMAT xlsx, HEADER true"),
    "data.avro": ("avro", "FORMAT avro"),
    "data.vortex": ("vortex", "FORMAT vortex"),
}
GEO_DRIVERS = {
    "shape.geojson": "GeoJSON",
    "shape.gpkg": "GPKG",
    "shape.kml": "KML",
    "shape.fgb": "FlatGeobuf",
    "shape.gml": "GML",
    "shape.shp": "ESRI Shapefile",
}


def write(path, query, options, extension=None):
    with duckdb.connect() as connection:
        if extension:
            connection.execute(f"INSTALL {extension}")
            connection.execute(f"LOAD {extension}")
        connection.execute(
            f"COPY {query} TO '{str(path).replace(chr(39), chr(39) * 2)}' ({options})"
        )
    return path


def write_data(path):
    suffix = os.path.basename(path).partition(".")[2]
    extension, options = COPY_OPTIONS[f"data.{suffix}"]
    return write(path, ROWS, options, extension)


def file_source(path, **options):
    return FileSource(name="data", type="file", file=str(path), **options)


def read(source):
    rows = source.read_sql(f"SELECT * FROM {source._quote_table(source.name)}")
    return [tuple(row.values()) for row in rows]


@pytest.mark.parametrize("filename", COPY_OPTIONS)
def test_each_tabular_format_is_read_from_its_extension(tmp_path, filename):
    path = write_data(tmp_path / filename)

    assert sorted(read(file_source(path))) == [(1, "West"), (2, "East")]


@pytest.mark.parametrize("filename", GEO_DRIVERS)
def test_each_geospatial_format_reads_its_geometry_as_text(tmp_path, filename):
    path = tmp_path / filename
    write(path, POINT, f"FORMAT gdal, DRIVER '{GEO_DRIVERS[filename]}'", "spatial")

    (row,) = read(file_source(path))

    assert "POINT (1 2)" in row
    json.dumps(row)


def test_gpx_waypoints_are_read_by_layer(tmp_path):
    (tmp_path / "walk.gpx").write_text(
        '<?xml version="1.0"?><gpx version="1.1" creator="t" '
        'xmlns="http://www.topografix.com/GPX/1/1">'
        '<wpt lat="2" lon="1"><name>start</name></wpt></gpx>'
    )
    source = file_source(tmp_path / "walk.gpx", layer="waypoints")

    assert source.read_sql("SELECT name, geom FROM data") == [
        {"name": "start", "geom": "POINT (1 2)"}
    ]


def test_geoparquet_geometry_is_read_as_text(tmp_path):
    path = write(tmp_path / "shape.parquet", POINT, "FORMAT parquet", "spatial")

    assert read(file_source(path)) == [(1, "POINT (1 2)")]


def test_a_geospatial_name_does_not_open_another_file(tmp_path):
    (tmp_path / "secret.csv").write_text("a\nhidden\n")
    (tmp_path / "trick.geojson").write_text(
        '<OGRVRTDataSource><OGRVRTLayer name="secret"><SrcDataSource>'
        f"{tmp_path / 'secret.csv'}</SrcDataSource></OGRVRTLayer></OGRVRTDataSource>"
    )

    with pytest.raises(Exception, match="Could not read"):
        read(file_source(tmp_path / "trick.geojson"))


def test_a_delta_table_directory_is_read_with_its_format(tmp_path):
    table = tmp_path / "orders"
    (table / "_delta_log").mkdir(parents=True)
    part = write(table / "part.parquet", ROWS, "FORMAT parquet")
    fields = [
        {"name": name, "type": type_, "nullable": True, "metadata": {}}
        for name, type_ in (("id", "integer"), ("region", "string"))
    ]
    actions = [
        {"protocol": {"minReaderVersion": 1, "minWriterVersion": 2}},
        {
            "metaData": {
                "id": "orders",
                "format": {"provider": "parquet", "options": {}},
                "schemaString": json.dumps({"type": "struct", "fields": fields}),
                "partitionColumns": [],
                "configuration": {},
                "createdTime": 0,
            }
        },
        {
            "add": {
                "path": "part.parquet",
                "partitionValues": {},
                "size": part.stat().st_size,
                "modificationTime": 0,
                "dataChange": True,
            }
        },
    ]
    log = table / "_delta_log" / f"{0:020}.json"
    log.write_text("\n".join(json.dumps(action) for action in actions))

    assert sorted(read(file_source(table, format="delta"))) == [(1, "West"), (2, "East")]


@pytest.mark.skipif(
    not os.environ.get("VISIVO_TEST_LANCE"), reason="DuckDB's lance extension is 240 MB"
)
def test_a_lance_dataset_directory_is_read(tmp_path):
    path = write(tmp_path / "data.lance", ROWS, "FORMAT lance", "lance")

    assert sorted(read(file_source(path))) == [(1, "West"), (2, "East")]


@pytest.mark.parametrize("encoding", ["latin-1", "utf-16"])
def test_csv_encoding_is_used(tmp_path, encoding):
    (tmp_path / "data.csv").write_bytes("city,n\nMálaga,1\n".encode(encoding))

    assert read(file_source(tmp_path / "data.csv", encoding=encoding)) == [("Málaga", 1)]


def test_the_first_csv_row_is_the_header_even_when_it_looks_like_data(tmp_path):
    (tmp_path / "data.csv").write_text("name,2020,2021\na,1,2\n")

    source = file_source(tmp_path / "data.csv")

    assert source.read_sql("SELECT * FROM data") == [{"name": "a", "2020": 1, "2021": 2}]
    assert len(read(file_source(tmp_path / "data.csv", has_header=False))) == 2


def test_the_csv_delimiter_is_detected_and_can_be_set(tmp_path):
    (tmp_path / "data.csv").write_text("a;b\n1;2\n")

    assert read(file_source(tmp_path / "data.csv")) == [(1, 2)]
    assert read(file_source(tmp_path / "data.csv", delimiter="|")) == [("1;2",)]


def test_excel_reads_the_named_sheet(tmp_path):
    path = write(tmp_path / "book.xlsx", ROWS, "FORMAT xlsx, HEADER true, SHEET 'FY26'", "excel")

    assert len(read(file_source(path, sheet="FY26"))) == 2


def test_format_reads_a_file_whose_extension_does_not_say(tmp_path):
    path = tmp_path / "export.dat"
    write(path, ROWS, "FORMAT parquet")

    assert len(read(file_source(path, format="parquet"))) == 2


def test_normalize_names_renames_columns(tmp_path):
    (tmp_path / "data.csv").write_text("Status (checked Nov 3),pay,Pay ($)\nok,1,2\n")

    source = file_source(tmp_path / "data.csv", normalize_names=True)

    assert source.read_sql("SELECT status_checked_nov_3, pay, pay_2 FROM data") == [
        {"status_checked_nov_3": "ok", "pay": 1, "pay_2": 2}
    ]


@pytest.mark.parametrize("suffix", ["csv", "parquet", "json", "avro", "vortex", "xlsx"])
@pytest.mark.parametrize(
    "stem, sibling", [("it's", "x"), ("sales[1]", "sales1"), ("star*", "star2")]
)
def test_an_odd_name_reads_only_that_file(tmp_path, suffix, stem, sibling):
    path = write_data(tmp_path / f"{stem}.{suffix}")
    write_data(tmp_path / f"{sibling}.{suffix}")

    assert len(read(file_source(path))) == 2


def test_get_schema_lists_the_view_and_its_columns(tmp_path):
    source = file_source(write_data(tmp_path / "data.parquet"))

    schema = source.get_schema()

    (table,) = schema["tables"].values()
    assert list(table["columns"]) == ["id", "region"]
    assert schema["metadata"]["source_type"] == "file"


@pytest.mark.parametrize(
    "config, message",
    [
        ({"file": "notes.dat"}, "Cannot tell the format of 'notes.dat'"),
        ({"file": "shop.duckdb"}, "Use `type: duckdb`"),
        ({"file": "shop.sqlite3"}, "Use `type: sqlite`"),
        ({"file": "book.xls"}, "Save it as .xlsx"),
        ({"file": "a.parquet", "delimiter": ","}, "`delimiter` applies only to CSV files"),
        ({"file": "a.json", "has_header": True}, "only to CSV and Excel files"),
        ({"file": "a.csv", "sheet": "x"}, "`sheet` applies only to Excel files"),
        ({"file": "a.csv", "layer": "x"}, "`layer` applies only to Geospatial files"),
    ],
)
def test_a_config_duckdb_cannot_read_is_refused_when_saved(config, message):
    with pytest.raises(ValidationError, match=message.replace("(", r"\(")):
        TypeAdapter(SourceField).validate_python({"name": "data", "type": "file", **config})


def test_a_missing_file_and_a_wrong_kind_of_path_are_named(tmp_path):
    with pytest.raises(Exception, match="File not found for source 'data'"):
        read(file_source(tmp_path / "gone.parquet"))
    (tmp_path / "folder.parquet").mkdir()
    with pytest.raises(Exception, match="reads Parquet from a file"):
        read(file_source(tmp_path / "folder.parquet"))


def test_the_format_field_lists_every_registered_format():
    assert set(FileFormatName.__args__) == set(FILE_FORMATS)


def test_the_agent_cannot_call_any_reader_directly():
    readers = {f.reader.lower() for f in FILE_FORMATS.values() if f.reader}
    assert readers <= FORBIDDEN_FUNCTIONS


def test_a_gzipped_file_is_not_mistaken_for_another_format(tmp_path):
    (tmp_path / "data.json.gz").write_bytes(gzip.compress(b'[{"a": {"b": [1, 2]}}]'))

    assert read(file_source(tmp_path / "data.json.gz")) == [({"b": [1, 2]},)]
