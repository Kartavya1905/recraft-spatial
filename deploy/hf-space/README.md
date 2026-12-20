---
title: ReCraft Spatial API
emoji: ♻️
colorFrom: green
colorTo: gray
sdk: gradio
sdk_version: 6.34.0
python_version: "3.12"
app_file: space_app.py
pinned: false
license: mit
short_description: Waste-to-product design API (OWLv2 detection, safety gate)
---

# ReCraft Spatial API

The backend for [ReCraft Spatial](https://github.com/Kartavya1905/recraft-spatial), built for Arbiter Hacks V1 (Theme Track: Rethinking Waste).

`space_app.py` downloads a pinned commit of the public GitHub repository and serves its FastAPI backend. OWLv2 runs on the CPU with open weights, and the Space needs no secrets.

Health check: `/api/v1/health`
