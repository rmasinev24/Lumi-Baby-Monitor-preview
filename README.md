# Lumi Baby Monitor — Preview 1.0.20

Preview обновлён на базе исходной версии 1.0.19. Основной репозиторий `rmasinev24/Lumi-Baby-Monitor` и его `main` не изменяются.

## Сопряжение 1.0.20

- На детском блоке после запуска камеры нажать «Создать код подключения».
- Код состоит из 8 символов и действует 5 минут.
- На родительском устройстве запустить монитор, ввести код и нажать «Подключиться».
- SDP offer/answer и ICE-кандидаты передаются через Metered Realtime Messaging (`SignallingClient`).
- Видеопоток, аудио и команды управления остаются на отдельном прямом WebRTC PeerConnection.
- Для WebRTC используется пустой список ICE-серверов (`iceServers: []`): TURN и облачный медиарелей не используются.
- После установления прямого соединения код становится недействительным.

Publishable Key хранится в клиентском коде. Это публичный ключ; доступ ограничивается настройками Metered для канала `lumi-room-*`.

## Сохранённые функции

Переключение камеры, управление микрофонами, качество видео, Night Vision, PiP, полноэкранный режим и управление через WebRTC DataChannel сохранены из 1.0.19.

## Проверки

```bash
node --test tests/*.test.js
node --check local-app.js
node --check backend/server.js
node --check sw.js
```

Preview: https://rmasinev24.github.io/Lumi-Baby-Monitor-preview/
