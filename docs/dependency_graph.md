# Task Dependency Graph — Remiel (Extended Research MVP)

Сплошные стрелки — жёсткие зависимости. Пунктир — интеграция через контракт: до интеграции поток работает на моках. Критический путь выделен `==>`.

```mermaid
flowchart LR
  G0([G0 approval ~00:00]) ==> S0[S0 contracts 1.5h]
  G0 --> S5a[S5a Geo data]
  G0 --> S5b[S5b KB + human review]
  G0 --> S13[S13 scaffold + CI]
  ENV([user: Android SDK+JDK21]) ==> POC[MOB-PoC APK]
  S0 --> S1[S1 CORE + CLI]
  S0 --> S2[S2 GRAPH]
  S0 --> S4[S4 RISK + Counterfactual + SOS]
  S0 --> S6[S6 AI]
  S0 ==> S7[S7 ANDROID plugins]
  POC ==> S7
  S0 ==> S8[S8 UI]
  S0 --> S9[S9 VEHICLE]
  S0 --> S10[S10 PREDICT]
  S0 --> S11[S11 PSP server]
  S0 --> S12[S12 QA fixtures/oracle]
  S3[S3 BMSSP research] -.-> S2
  S2 --> S1
  S4 --> S1
  S5a -.-> S1
  S5b -.-> S6
  S2 -.-> S10
  S2 -.-> S11
  S1 --> I1([I1 29.11 10:00: CLI in Docker, APK skeleton])
  S13 --> I1
  S12 --> I1
  S7 ==> I2([I2 29.11 18:00: all streams in APK])
  S8 ==> I2
  S6 -.-> I2
  S9 -.-> I2
  S10 -.-> I2
  S11 -.-> I2
  I1 --> I2
  OBDP[OBD-PoC transport id] -.-> S9
  I2 ==> FIELD[user field test 18:00-21:00]
  FIELD ==> I3([I3 30.11 01:00 feature freeze])
  S12 --> EVAL[eval + ablations + val metrics]
  S6 --> EVAL
  EVAL --> I3
  I3 ==> VERIFY[independent verification 01:00-05:00]
  VERIFY ==> REL[release: package, SHA-256, APK, docs 05:00-09:00]
  REL ==> VIDEO[user: video 06:00-09:00]
  VIDEO ==> SUB([submit 11:00])
  REL --> SUB
```

## Критический путь

`ENV → MOB-PoC → S7 ANDROID + S8 UI → I2 → полевой тест → I3 → проверка → release → видео → сдача`

Запас конкурсного пути (S0 → S2/S4 → S1 → I1 → eval) составляет около 8 ч. Он не на критическом пути, но **имеет приоритет при конфликте за ресурсы** (машина и внимание пользователя).
