#include <Wire.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>

Adafruit_MPU6050 imu;

constexpr int SDA_PIN = 8;
constexpr int SCL_PIN = 17;
constexpr uint8_t IMU_ADDRESS = 0x68;

constexpr float RAD_TO_DEGREES = 57.2957795f;

void setup() {
  Serial.begin(115200);
  delay(1500);

  Serial.println();
  Serial.println("No Mouse: IMU sensor test");

  // Explicitly select the ESP32-S3 pins used for I2C.
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setClock(100000);  // 100 kHz

  if (!imu.begin(IMU_ADDRESS, &Wire)) {
    Serial.println("ERROR: MPU6050 initialization failed.");
    Serial.printf("Check power, ground, SDA=%d, SCL=%d, and AD0=GND.\n", SDA_PIN, SCL_PIN);

    while (true) {
      delay(1000);
    }
  }

  // Measurement limits for this initial hand-motion test.
  imu.setAccelerometerRange(MPU6050_RANGE_4_G);
  imu.setGyroRange(MPU6050_RANGE_500_DEG);

  // Sensor's built-in low-pass filter reduces high-frequency noise.
  imu.setFilterBandwidth(MPU6050_BAND_21_HZ);

  Serial.println("MPU6050 initialized at I2C address 0x68.");
  Serial.println("Acceleration range: +/-4 g");
  Serial.println("Gyroscope range: +/-500 degrees/second");
  Serial.println("Try holding still, tilting, and rotating the sensor.");
}

void loop() {
  sensors_event_t acceleration;
  sensors_event_t rotation;
  sensors_event_t temperature;

  imu.getEvent(&acceleration, &rotation, &temperature);

  Serial.printf("\nTime: %.1f seconds\n", millis() / 1000.0);

  Serial.printf(
    "Acceleration (m/s^2): X=%8.2f  Y=%8.2f  Z=%8.2f\n",
    acceleration.acceleration.x,
    acceleration.acceleration.y,
    acceleration.acceleration.z
  );

  Serial.printf(
    "Rotation     (deg/s): X=%8.2f  Y=%8.2f  Z=%8.2f\n",
    rotation.gyro.x * RAD_TO_DEGREES,
    rotation.gyro.y * RAD_TO_DEGREES,
    rotation.gyro.z * RAD_TO_DEGREES
  );

  Serial.printf(
    "Chip temperature (C): %.2f\n",
    temperature.temperature
  );

  delay(500);  // Slow output for easy reading.
}