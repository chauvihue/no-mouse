#include <Arduino.h>
#include <BLE2902.h>
#include <BLEDevice.h>
#include <BLEHIDDevice.h>
#include <BLESecurity.h>
#include <atomic>
#include <cstring>
#include "hid_mouse.h"

namespace {
// One report with two buttons, signed 16-bit relative X/Y and a signed 8-bit wheel.
// Hosts cache this layout, so after changing it the device must be removed and paired again.
uint8_t reportMap[] = {
  0x05, 0x01,        // Generic Desktop
  0x09, 0x02,        // Mouse
  0xa1, 0x01,        // Application collection
  0x85, 0x01,        // Report ID 1
  0x09, 0x01,        // Pointer
  0xa1, 0x00,        // Physical collection
  0x05, 0x09,        // Button page
  0x19, 0x01, 0x29, 0x02,
  0x15, 0x00, 0x25, 0x01,
  0x75, 0x01, 0x95, 0x02,
  0x81, 0x02,        // Two button bits
  0x75, 0x06, 0x95, 0x01,
  0x81, 0x03,        // Six padding bits
  0x05, 0x01,
  0x09, 0x30, 0x09, 0x31,
  0x16, 0x01, 0x80,  // -32767
  0x26, 0xff, 0x7f,  // 32767
  0x75, 0x10, 0x95, 0x02,
  0x81, 0x06,        // Relative X/Y
  0x09, 0x38,        // Wheel
  0x15, 0x81,        // -127
  0x25, 0x7f,        // 127
  0x75, 0x08, 0x95, 0x01,
  0x81, 0x06,        // Relative wheel
  0xc0, 0xc0
};

BLECharacteristic* report = nullptr;
BLE2902* subscription = nullptr;
BLEServer* server = nullptr;
esp_bd_addr_t peer = {};
std::atomic<uint32_t> linkState{0};  // low bit = connected, upper bits identify the link

class LinkCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer*, esp_ble_gatts_cb_param_t* param) override {
    memcpy(peer, param->connect.remote_bda, sizeof(peer));
  }
  void onConnect(BLEServer*) override { linkState = (linkState.load() + 2) | 1; }
  void onDisconnect(BLEServer*) override {
    linkState = (linkState.load() + 2) & ~1u;
    subscription->setNotifications(false);
    BLEDevice::startAdvertising();
  }
};

bool fallbackLink = false;

void requestLink(uint16_t slowest) {
  server->updateConnParams(peer, cfg::LINK_INTERVAL, slowest, 0, cfg::LINK_TIMEOUT);
}

void onGapEvent(esp_gap_ble_cb_event_t event, esp_ble_gap_cb_param_t* param) {
  if (event != ESP_GAP_BLE_UPDATE_CONN_PARAMS_EVT || fallbackLink) return;
  if (param->update_conn_params.status == ESP_BT_STATUS_SUCCESS) return;
  fallbackLink = true;
  requestLink(cfg::LINK_INTERVAL_FALLBACK);
}

// A bonded host subscribes once and expects the device to remember it, so many hosts don't write the
// subscription again when they reconnect. Restore it as soon as the link is encrypted.
class BondCallbacks : public BLESecurityCallbacks {
  uint32_t onPassKeyRequest() override { return 0; }
  void onPassKeyNotify(uint32_t) override {}
  bool onSecurityRequest() override { return true; }
  bool onConfirmPIN(uint32_t) override { return true; }
  void onAuthenticationComplete(esp_ble_auth_cmpl_t result) override {
    if (!result.success) return;
    subscription->setNotifications(true);
    fallbackLink = false;
    requestLink(cfg::LINK_INTERVAL);
  }
};

class ReportCallbacks : public BLECharacteristicCallbacks {
 public:
  bool sent = false;
  void onStatus(BLECharacteristic*, Status status, uint32_t) override {
    sent = status == Status::SUCCESS_NOTIFY;
  }
};

LinkCallbacks linkCallbacks;
BondCallbacks bondCallbacks;
ReportCallbacks reportCallbacks;
BLESecurity security;

bool sendReport(uint8_t buttons, int16_t x, int16_t y, int8_t wheel = 0) {
  const uint16_t ux = x, uy = y;
  uint8_t buf[] = {buttons, static_cast<uint8_t>(ux), static_cast<uint8_t>(ux >> 8),
                    static_cast<uint8_t>(uy), static_cast<uint8_t>(uy >> 8),
                    static_cast<uint8_t>(wheel)};
  report->setValue(buf, sizeof(buf));
  reportCallbacks.sent = false;
  report->notify();
  return reportCallbacks.sent;
}
}  // namespace

void HidMouse::begin() {
  BLEDevice::init(cfg::BLE_NAME);
  BLEDevice::setEncryptionLevel(ESP_BLE_SEC_ENCRYPT_NO_MITM);
  BLEDevice::setSecurityCallbacks(&bondCallbacks);
  BLEDevice::setCustomGapHandler(onGapEvent);
  security.setAuthenticationMode(ESP_LE_AUTH_BOND);
  security.setCapability(ESP_IO_CAP_NONE);
  security.setInitEncryptionKey(ESP_BLE_ENC_KEY_MASK | ESP_BLE_ID_KEY_MASK);
  security.setRespEncryptionKey(ESP_BLE_ENC_KEY_MASK | ESP_BLE_ID_KEY_MASK);

  server = BLEDevice::createServer();
  server->setCallbacks(&linkCallbacks);
  auto* hid = new BLEHIDDevice(server);
  report = hid->inputReport(1);
  subscription = static_cast<BLE2902*>(report->getDescriptorByUUID(BLEUUID(uint16_t(0x2902))));
  report->setCallbacks(&reportCallbacks);
  uint8_t neutral[6] = {};
  report->setValue(neutral, sizeof(neutral));
  hid->manufacturer()->setValue("No Mouse Team");
  hid->pnp(0x01, 0x02e5, 0x0001, 0x0100);
  hid->hidInfo(0, 0x02);
  hid->reportMap(reportMap, sizeof(reportMap));
  hid->startServices();
  hid->setBatteryLevel(100);

  auto* advertising = BLEDevice::getAdvertising();
  BLEAdvertisementData advert, scan;
  advert.setFlags(ESP_BLE_ADV_FLAG_GEN_DISC | ESP_BLE_ADV_FLAG_BREDR_NOT_SPT);
  advert.setAppearance(HID_MOUSE);
  advert.setCompleteServices(hid->hidService()->getUUID());
  scan.setName(cfg::BLE_NAME);
  advertising->setAdvertisementData(advert);
  advertising->setScanResponseData(scan);
  advertising->setScanResponse(true);
  advertising->start();
}

void HidMouse::clearMotion() {
  delta_ = Vec2();
  wheel_ = 0;
  samples_ = 0;
  historyNext_ = historyCount_ = 0;
}

bool HidMouse::syncConnection() {
  const uint32_t connection = linkState.load();
  if (connection != connection_) {
    connection_ = connection;
    buttons_ = pending_ = 0;
    rewindX_ = rewindY_ = 0;
    freezing_ = false;
    clearMotion();
  }
  return (connection & 1) && subscription->getNotifications();
}

void HidMouse::accumulate(Vec2 delta, float wheel) {
  if (freezing_ || !(connection_ & 1)) return;
  ++samples_;
  delta_.x = clampf(delta_.x + delta.x, -32767, 32767);
  delta_.y = clampf(delta_.y + delta.y, -32767, 32767);
  wheel_ = clampf(wheel_ + wheel, -127, 127);
}

// Queues a move that cancels everything sent since `sinceMs`.
void HidMouse::setRewind(uint32_t sinceMs) {
  int32_t x = 0, y = 0;
  for (int i = 0; i < historyCount_; ++i) {
    const auto& move = history_[i];
    if (static_cast<int32_t>(move.ms - sinceMs) < 0) continue;
    x += move.x;
    y += move.y;
  }
  rewindX_ = -clampf(x, -32767, 32767);
  rewindY_ = -clampf(y, -32767, 32767);
}

void HidMouse::click(ClickButton button, uint32_t now) {
  if (!syncConnection() || buttons_ || pending_) return;
  // Rewind the relative reports sent between the tap and classification.
  setRewind(now - cfg::CLICK_LOOKBACK_MS);
  clearMotion();
  clickAt_ = now;
  freezing_ = true;
  pending_ = static_cast<uint8_t>(button);
  sendClick(now);
}

// Sends the rewind, then the press if there is one. A congested link refuses reports, so service()
// calls this again.
void HidMouse::sendClick(uint32_t now) {
  if (now - clickAt_ > cfg::CLICK_RETRY_MS) {
    pending_ = 0;
    rewindX_ = rewindY_ = 0;
    return;
  }
  if (rewindX_ || rewindY_) {
    if (!sendReport(0, rewindX_, rewindY_)) return;
    rewindX_ = rewindY_ = 0;
  }
  if (!pending_) return;
  if (!sendReport(pending_, 0, 0)) return;
  buttons_ = pending_;
  pending_ = 0;
  clickAt_ = now;
}

void HidMouse::service(uint32_t now) {
  if (!syncConnection()) {
    clearMotion();
    return;
  }
  sendClick(now);
  if (buttons_ && now - clickAt_ >= cfg::CLICK_PULSE_MS && sendReport(0, 0, 0)) buttons_ = 0;
  if (freezing_ && !pending_ && now - clickAt_ >= cfg::CLICK_FREEZE_MS) freezing_ = false;
  // Pace reports by sensor samples, not by the clock, so each one carries the same amount of motion.
  if (buttons_ || freezing_ || samples_ < cfg::REPORT_MS * cfg::SAMPLE_HZ / 1000) return;
  samples_ = 0;
  const int16_t x = static_cast<int16_t>(delta_.x), y = static_cast<int16_t>(delta_.y);
  const int8_t wheel = static_cast<int8_t>(wheel_);  // whole notches; the fraction carries over
  if ((x || y || wheel) && sendReport(0, x, y, wheel)) {
    delta_.x -= x;
    delta_.y -= y;
    wheel_ -= wheel;
    history_[historyNext_] = {now, x, y};
    historyNext_ = (historyNext_ + 1) % HISTORY;
    if (historyCount_ < HISTORY) ++historyCount_;
  }
}

void HidMouse::rewind(uint32_t sinceMs, uint32_t now) {
  syncConnection();
  setRewind(sinceMs);
  clearMotion();
  pending_ = 0;
  clickAt_ = buttons_ ? now - cfg::CLICK_PULSE_MS : now;  // release a held button, or start the retry window
  sendClick(now);
}

void HidMouse::stopMotion(uint32_t now) {
  clearMotion();
  pending_ = 0;
  rewindX_ = rewindY_ = 0;
  if (buttons_) clickAt_ = now - cfg::CLICK_PULSE_MS;
}
