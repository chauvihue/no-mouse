#include <Arduino.h>
#include <BLE2902.h>
#include <BLEDevice.h>
#include <BLEHIDDevice.h>
#include <BLESecurity.h>
#include <atomic>
#include "hid_mouse.h"

namespace {
// One report with two buttons and signed 16-bit relative X/Y.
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
  0xc0, 0xc0
};

BLECharacteristic* report = nullptr;
BLE2902* subscription = nullptr;
std::atomic<uint32_t> linkState{0};  // low bit = connected, upper bits identify the link

class LinkCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer*) override { linkState = (linkState.load() + 2) | 1; }
  void onDisconnect(BLEServer*) override {
    linkState = (linkState.load() + 2) & ~1u;
    subscription->setNotifications(false);
    BLEDevice::startAdvertising();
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
ReportCallbacks reportCallbacks;
BLESecurity security;

bool sendReport(uint8_t buttons, int16_t x, int16_t y) {
  const uint16_t ux = x, uy = y;
  uint8_t buf[] = {buttons, static_cast<uint8_t>(ux), static_cast<uint8_t>(ux >> 8),
                    static_cast<uint8_t>(uy), static_cast<uint8_t>(uy >> 8)};
  report->setValue(buf, sizeof(buf));
  reportCallbacks.sent = false;
  report->notify();
  return reportCallbacks.sent;
}
}  // namespace

void HidMouse::begin() {
  BLEDevice::init(cfg::BLE_NAME);
  BLEDevice::setEncryptionLevel(ESP_BLE_SEC_ENCRYPT_NO_MITM);
  security.setAuthenticationMode(ESP_LE_AUTH_BOND);
  security.setCapability(ESP_IO_CAP_NONE);
  security.setInitEncryptionKey(ESP_BLE_ENC_KEY_MASK | ESP_BLE_ID_KEY_MASK);
  security.setRespEncryptionKey(ESP_BLE_ENC_KEY_MASK | ESP_BLE_ID_KEY_MASK);

  auto* server = BLEDevice::createServer();
  server->setCallbacks(&linkCallbacks);
  auto* hid = new BLEHIDDevice(server);
  report = hid->inputReport(1);
  subscription = static_cast<BLE2902*>(report->getDescriptorByUUID(BLEUUID(uint16_t(0x2902))));
  report->setCallbacks(&reportCallbacks);
  uint8_t neutral[5] = {};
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
  historyNext_ = historyCount_ = 0;
}

bool HidMouse::syncConnection() {
  const uint32_t connection = linkState.load();
  if (connection != connection_) {
    connection_ = connection;
    buttons_ = 0;
    freezing_ = false;
    clearMotion();
  }
  return (connection & 1) && subscription->getNotifications();
}

void HidMouse::accumulate(Vec2 delta) {
  if (freezing_ || !(connection_ & 1)) return;
  delta_.x = clampf(delta_.x + delta.x, -32767, 32767);
  delta_.y = clampf(delta_.y + delta.y, -32767, 32767);
}

void HidMouse::click(ClickButton button, uint32_t now) {
  if (!syncConnection() || buttons_) return;
  int32_t x = 0, y = 0;
  for (int i = 0; i < historyCount_; ++i) {
    const auto& move = history_[i];
    if (now - move.ms > cfg::CLICK_LOOKBACK_MS) continue;
    x += move.x;
    y += move.y;
  }
  clearMotion();
  clickAt_ = now;
  freezing_ = true;
  // Rewind the relative reports sent between the tap and classification.
  if (x || y) sendReport(0, -clampf(x, -32767, 32767), -clampf(y, -32767, 32767));
  const auto mask = static_cast<uint8_t>(button);
  if (sendReport(mask, 0, 0)) buttons_ = mask;
}

void HidMouse::service(uint32_t now) {
  if (!syncConnection()) {
    clearMotion();
    return;
  }
  if (buttons_ && now - clickAt_ >= cfg::CLICK_PULSE_MS && sendReport(0, 0, 0)) buttons_ = 0;
  if (freezing_ && now - clickAt_ >= cfg::CLICK_FREEZE_MS) freezing_ = false;
  if (buttons_ || freezing_ || now - lastReport_ < cfg::REPORT_MS) return;
  lastReport_ = now;
  const int16_t x = static_cast<int16_t>(delta_.x), y = static_cast<int16_t>(delta_.y);
  if ((x || y) && sendReport(0, x, y)) {
    delta_.x -= x;
    delta_.y -= y;
    history_[historyNext_] = {now, x, y};
    historyNext_ = (historyNext_ + 1) % HISTORY;
    if (historyCount_ < HISTORY) ++historyCount_;
  }
}

void HidMouse::stopMotion(uint32_t now) {
  clearMotion();
  if (buttons_) clickAt_ = now - cfg::CLICK_PULSE_MS;
}
