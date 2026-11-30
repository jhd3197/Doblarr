"""requirements.txt (Docker, run from source) must match pyproject's dependencies."""

import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _names(specs) -> set[str]:
    return {re.split(r"[\[<>=!~ ]", spec.strip(), maxsplit=1)[0].lower() for spec in specs}


def test_requirements_list_every_core_dependency():
    pyproject = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    lines = (ROOT / "requirements.txt").read_text(encoding="utf-8").splitlines()
    required = [line.split("#")[0] for line in lines if line.strip() and not line.startswith("#")]
    assert _names(required) == _names(pyproject["project"]["dependencies"])


def test_marcarr_is_a_core_dependency_from_pypi_and_the_old_extra_still_installs():
    project = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]
    core = [spec for spec in project["dependencies"] if spec.startswith("marcarr")]
    assert core == ["marcarr>=0.3.2,<0.4"]
    assert project["optional-dependencies"]["marcarr"] == core
    # A direct URL in the metadata would keep a release off PyPI.
    every = project["dependencies"] + sum(project["optional-dependencies"].values(), [])
    assert not [spec for spec in every if "@" in spec or "git+" in spec]


# Values the app sets on a job or a run, never a person in config.yaml, and
# translate.locale, kept only so old files still load (it migrates).
NOT_USER_SETTINGS = {
    "translate.reference_file", "translate.holdout_files", "translate.locale", "dub.version_name",
    "dub.line_edits", "dub.candidates", "levels.gains", "analysis.stages", "adaptive.lines",
    "knowledge.pack_releases",
}


def test_every_setting_is_documented_in_the_example():
    import yaml

    from doblarr.config_schema import ConfigModel

    text = (ROOT / "config.example.yaml").read_text(encoding="utf-8")
    example = yaml.safe_load(text) or {}
    missing = []
    for section, field in ConfigModel.model_fields.items():
        for key in field.annotation.model_fields:
            dotted = f"{section}.{key}"
            listed = key in (example.get(section) or {}) or f"# {key}:" in text
            if not listed and dotted not in NOT_USER_SETTINGS:
                missing.append(dotted)
    assert missing == [], "document these in config.example.yaml: " + ", ".join(missing)


def test_the_example_configs_are_valid():
    import yaml

    from doblarr.config import DEFAULTS, _deep_merge
    from doblarr.config_schema import config_problems

    for name in ("config.example.yaml", "config.docker.example.yaml"):
        data = yaml.safe_load((ROOT / name).read_text(encoding="utf-8"))
        assert config_problems(_deep_merge(DEFAULTS, data)) == [], name


def test_the_package_includes_every_subpackage():
    from setuptools import find_packages

    found = set(find_packages(str(ROOT), include=["doblarr", "doblarr.*"]))
    on_disk = {".".join(p.relative_to(ROOT).parts[:-1])
               for p in (ROOT / "doblarr").rglob("__init__.py")}
    assert on_disk <= found


def test_relative_links_in_the_docs_resolve():
    docs = [ROOT / "README.md", *(ROOT / "docs").glob("*.md")]
    broken = []
    for doc in docs:
        for target in re.findall(r"\]\(([^)#\s]+)(?:#[^)]*)?\)", doc.read_text(encoding="utf-8")):
            if target.startswith(("http://", "https://", "mailto:")):
                continue
            if not (doc.parent / target).exists():
                broken.append(f"{doc.relative_to(ROOT)} -> {target}")
    assert broken == []


def test_the_server_finds_the_ui_an_installed_package_carries(tmp_path):
    from doblarr.server import _web_dir

    package = tmp_path / "doblarr"
    assert _web_dir(package) == tmp_path / "ui" / "dist"   # a checkout
    (package / "ui").mkdir(parents=True)                    # the release pipeline's wheel
    assert _web_dir(package) == package / "ui"
    (package / "web").mkdir()                               # setup.py's wheel
    assert _web_dir(package) == package / "web"


def test_the_release_pipelines_ui_copy_is_package_data():
    pyproject = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    assert "ui/**/*" in pyproject["tool"]["setuptools"]["package-data"]["doblarr"]
