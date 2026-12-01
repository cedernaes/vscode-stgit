#!/usr/bin/env bash
# Creates an example project with an StGit patch stack that shows off the StGit
# view: Git history, applied, unapplied and empty patches, a rename, staged and
# unstaged changes, and a submodule that has a patch stack of its own.
#
#   src/docs/screenshot/example-repo.sh <directory>
#
# Open <directory>/meteo in VS Code and run "StGit: Open..." (Ctrl-C Ctrl-I).
# The remotes that the project and its submodule track are created in
# <directory>/remotes. `npm run screenshot` uses this script to take the
# example image.
set -euo pipefail

if [[ $# -ne 1 ]]; then
    echo "usage: $0 <directory>" >&2
    exit 2
fi
if [[ -e $1 && -n $(ls -A "$1") ]]; then
    echo "$1 is not empty" >&2
    exit 1
fi
mkdir -p "$1"
root=$(cd "$1" && pwd)

# The user's own Git configuration (signing, hooks, templates) stays out of it
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
# The submodule is cloned from a local path
git() { command git -c protocol.file.allow=always "$@"; }

# Fixed dates, so that the history has the same commit IDs on every run
clock=1791190800 # 2026-10-05 09:00 UTC
tick() {
    clock=$((clock + 14000 + (clock * 7) % 50000))
    export GIT_AUTHOR_DATE="$clock +0200" GIT_COMMITTER_DATE="$clock +0200"
}
author() {
    export GIT_AUTHOR_NAME=$1 GIT_AUTHOR_EMAIL=$2 GIT_COMMITTER_NAME=$1 GIT_COMMITTER_EMAIL=$2
}
commit() {
    tick
    git add -A
    git commit -q "$@"
}
# patch <name> <message>: records what is staged as a new patch on top of the stack
patch() {
    tick
    stg new --refresh --index -m "$2" "$1" >/dev/null
}
write() {
    mkdir -p "$(dirname "$1")"
    cat >"$1"
}
icon() {
    echo "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><title>$1</title></svg>" | write "icons/$1.svg"
}
# Keeps the history rows short; the StGit view uses the configured format
history_format="format:%h  %<(13,trunc)%an %s%d"

mkdir "$root/remotes"

# --- The submodule's upstream -------------------------------------------------
icons=$(mktemp -d)
trap 'rm -rf "$icons"' EXIT
cd "$icons"
git init -q -b main
author "Priya Raman" "priya@example.com"
write README.md <<'EOF'
# weather-icons

SVG icons for weather conditions.
EOF
icon sun
icon cloud
icon rain
commit -m "Initial import of the icon set"
icon snow
commit -m "Add a snow icon"
git tag v2.0
icon hail
icon sleet
commit -m "Add hail and sleet icons"
git tag v2.1
git clone -q --bare "$icons" "$root/remotes/weather-icons.git"

# --- The project's history ----------------------------------------------------
git init -q --bare -b main "$root/remotes/meteo.git"
mkdir "$root/meteo"
cd "$root/meteo"
git init -q -b main
git remote add origin "$root/remotes/meteo.git"
git config format.pretty "$history_format"

author "Maria Lind" "maria@example.com"
write README.md <<'EOF'
# meteo

Weather forecasts in your terminal.

    $ meteo forecast Stockholm
EOF
write pyproject.toml <<'EOF'
[project]
name = "meteo"
version = "0.1.0"
description = "Weather forecasts in your terminal"
requires-python = ">=3.11"
dependencies = ["httpx>=0.27"]

[project.scripts]
meteo = "meteo.cli:main"
EOF
write src/meteo/__init__.py <<'EOF'
"""Weather forecasts in your terminal."""

__version__ = "0.1.0"
EOF
commit -m "Initial commit"

write src/meteo/client.py <<'EOF'
from dataclasses import dataclass
from datetime import date

import httpx

API_URL = "https://api.example.com/v1"


@dataclass
class Day:
    date: date
    summary: str
    high: float
    low: float


class Client:
    def __init__(self, api_key=None, timeout=10.0):
        self.http = httpx.Client(base_url=API_URL, timeout=timeout)
        self.api_key = api_key

    def _get(self, path, **params):
        response = self.http.get(path, params={**params, "key": self.api_key})
        response.raise_for_status()
        return response.json()

    def forecast(self, place):
        days = self._get("/forecast", q=place)["days"]
        return [Day(date.fromisoformat(d["date"]), d["summary"], d["high"], d["low"]) for d in days]
EOF
write src/meteo/cli.py <<'EOF'
import argparse

from .client import Client


def main(argv=None):
    parser = argparse.ArgumentParser(prog="meteo")
    commands = parser.add_subparsers(dest="command", required=True)
    forecast = commands.add_parser("forecast", help="show the forecast for a place")
    forecast.add_argument("place")
    args = parser.parse_args(argv)

    client = Client()
    for day in client.forecast(args.place):
        print(f"{day.date:%a %d %b}  {day.summary:<20} {day.high:>4.0f}°")
EOF
commit -m "Add the forecast command"

author "Jonas Berg" "jonas@example.com"
write src/meteo/units.py <<'EOF'
def celsius_to_fahrenheit(celsius):
    return celsius * 9 / 5 + 32


def fahrenheit_to_celsius(fahrenheit):
    return (fahrenheit - 32) * 5 / 9
EOF
write tests/test_units.py <<'EOF'
from meteo.units import celsius_to_fahrenheit, fahrenheit_to_celsius


def test_freezing_point():
    assert celsius_to_fahrenheit(0) == 32


def test_round_trip():
    assert fahrenheit_to_celsius(celsius_to_fahrenheit(21.5)) == 21.5
EOF
commit -m "Convert temperatures between units"

author "Priya Raman" "priya@example.com"
git submodule add -q ../weather-icons.git vendor/weather-icons
git -C vendor/weather-icons checkout -q v2.0
commit -m "Add weather-icons as a submodule"

author "Tomás Ferreira" "tomas@example.com"
write src/meteo/config.py <<'EOF'
import os
import tomllib
from pathlib import Path

CONFIG_PATH = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "meteo" / "config.toml"


def load_config(path=CONFIG_PATH):
    if not path.exists():
        return {}
    with path.open("rb") as f:
        return tomllib.load(f)
EOF
perl -pi -e 's/^from \.client import Client$/$&\nfrom .config import load_config/; s/Client\(\)/Client(api_key=load_config().get("api_key"))/' src/meteo/cli.py
commit -m "Read the API key from a config file" -m "The key was passed on the command line, where it ends up in the shell history."

author "Jonas Berg" "jonas@example.com"
write tests/fixtures/forecast-v1.json <<'EOF'
{"days": [
    {"date": "2026-10-05", "summary": "Light rain", "high": 11.5, "low": 6.0},
    {"date": "2026-10-06", "summary": "Partly cloudy", "high": 13.0, "low": 5.5}
]}
EOF
write tests/test_client.py <<'EOF'
import json
from pathlib import Path

import httpx

from meteo.client import Client

FIXTURES = Path(__file__).parent / "fixtures"


def client_returning(*responses):
    responses = iter(responses)
    client = Client()
    client.http = httpx.Client(base_url="https://api.example.com/v1", transport=httpx.MockTransport(lambda request: next(responses)))
    return client


def test_forecast_parses_days():
    payload = json.loads((FIXTURES / "forecast-v1.json").read_text())
    days = client_returning(httpx.Response(200, json=payload)).forecast("Stockholm")
    assert [day.summary for day in days] == ["Light rain", "Partly cloudy"]
EOF
commit -m "Test the client against a recorded response"

author "Priya Raman" "priya@example.com"
cat >>pyproject.toml <<'EOF'

[tool.hatch.build.targets.wheel.force-include]
"vendor/weather-icons/icons" = "meteo/icons"
EOF
commit -m "Package the weather icons with the wheel"

author "Maria Lind" "maria@example.com"
write CHANGELOG.md <<'EOF'
# Changelog

## 0.4.0

- Read the API key from `~/.config/meteo/config.toml`.
- Package the weather icons with the wheel.
EOF
perl -pi -e 's/0\.1\.0/0.4.0/' pyproject.toml src/meteo/__init__.py
commit -m "Release 0.4.0"
git tag v0.4.0
git push -q -u origin main 2>/dev/null

# --- The patch stack ----------------------------------------------------------
author "Alex Morgan" "alex@example.com"
git config user.name "$GIT_AUTHOR_NAME"
git config user.email "$GIT_AUTHOR_EMAIL"
stg init

cat >>src/meteo/units.py <<'EOF'


def format_temperature(celsius, units):
    if units == "imperial":
        return f"{celsius_to_fahrenheit(celsius):.0f}°F"
    return f"{celsius:.0f}°C"
EOF
perl -pi -e 's/^(\s+)forecast\.add_argument\("place"\)$/$&\n${1}forecast.add_argument("--units", choices=["metric", "imperial"], default="metric")/;
             s/^from \.config import load_config$/$&\nfrom .units import format_temperature/;
             s/\{day\.high:>4\.0f\}°/{format_temperature(day.high, args.units):>5}/' src/meteo/cli.py
git add -A
patch add-units-option "Add a --units option to the forecast command"

git -C vendor/weather-icons checkout -q v2.1
git add vendor/weather-icons
patch update-weather-icons "Update weather-icons to 2.1"

git mv src/meteo/config.py src/meteo/settings.py
perl -pi -e 's/^from \.config import/from .settings import/' src/meteo/cli.py
git add -A
patch rename-config "Rename config.py to settings.py"

write src/meteo/cache.py <<'EOF'
import functools
import time


def cache(seconds):
    """Remembers what a method returns for each argument for the given number of seconds."""

    def decorator(method):
        entries = {}

        @functools.wraps(method)
        def wrapper(self, *args):
            hit = entries.get(args)
            if hit and time.monotonic() - hit[0] < seconds:
                return hit[1]
            value = method(self, *args)
            entries[args] = (time.monotonic(), value)
            return value

        return wrapper

    return decorator
EOF
perl -0pi -e 's/import httpx\n/import httpx\n\nfrom .cache import cache\n/; s/    def forecast/    \@cache(seconds=600)\n    def forecast/' src/meteo/client.py
git add -A
patch cache-forecasts "Cache forecasts for ten minutes"

perl -0pi -e 's/from dataclasses import dataclass\n/import time\n$&/;
              s/API_URL = .*\n/$&MAX_ATTEMPTS = 3\n/;
              s/        response = self\.http\.get.*?return response\.json\(\)\n/        for attempt in range(MAX_ATTEMPTS):
            try:
                response = self.http.get(path, params={**params, "key": self.api_key})
                response.raise_for_status()
                return response.json()
            except (httpx.TransportError, httpx.HTTPStatusError):
                if attempt == MAX_ATTEMPTS - 1:
                    raise
                time.sleep(0.5 * 2**attempt)
/s' src/meteo/client.py
cat >>tests/test_client.py <<'EOF'


def test_forecast_retries_server_errors(monkeypatch):
    monkeypatch.setattr("time.sleep", lambda seconds: None)
    payload = json.loads((FIXTURES / "forecast-v1.json").read_text())
    client = client_returning(httpx.Response(503), httpx.Response(200, json=payload))
    assert len(client.forecast("Stockholm")) == 2
EOF
git add -A
patch retry-requests $'Retry failed requests with exponential backoff\n\nThe forecast API answers with 503 for a few seconds while it deploys.\nThree attempts, half a second apart and doubling, get past that.'

write src/meteo/hourly.py <<'EOF'
def hourly(client, place, hours=12):
    # TODO: the API has no hourly endpoint yet
    raise NotImplementedError
EOF
perl -pi -e 's/^(\s+)args = parser\.parse_args\(argv\)$/${1}hourly = commands.add_parser("hourly", help="show the forecast hour by hour")\n${1}hourly.add_argument("place")\n$&/' src/meteo/cli.py
git add -A
patch hourly-forecast "[WIP] Show an hourly forecast"

tick
stg new -m "Experiment: async HTTP client" async-client >/dev/null
stg pop -n 2 >/dev/null

# --- Changes that are not in a patch yet --------------------------------------
perl -0pi -e 's/\n\n/\n\n## Unreleased\n\n- Retry requests that fail, and cache forecasts for ten minutes.\n\n/' CHANGELOG.md
write docs/retries.md <<'EOF'
# Retries

Requests that fail with a network error or a 5xx response are retried twice,
after half a second and after a second.
EOF
git add CHANGELOG.md docs/retries.md
perl -pi -e 's/^MAX_ATTEMPTS = 3$/MAX_ATTEMPTS = int(os.environ.get("METEO_MAX_ATTEMPTS", 3))/; s/^import time$/import os\n$&/' src/meteo/client.py
rm tests/fixtures/forecast-v1.json

# --- The submodule's own patch stack ------------------------------------------
cd vendor/weather-icons
git switch -q main
git config user.name "$GIT_AUTHOR_NAME"
git config user.email "$GIT_AUTHOR_EMAIL"
git config format.pretty "$history_format"
stg init
icon hail-night
git add -A
patch hail-night "Add a night variant of the hail icon"
perl -pi -e 's/<title>/<style>path { stroke: currentColor }<\/style>$&/' icons/rain.svg
git add -A
patch rain-contrast "Make the rain icon readable on dark backgrounds"
icon thunderstorm
git add -A
patch thunderstorm "[WIP] Animated thunderstorm icon"
stg pop >/dev/null

echo "Created $root/meteo"
