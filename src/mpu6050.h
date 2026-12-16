#pragma once
#include <stdint.h>
#include "vec3.h"

struct ImuSample {
  Vec3 accel_g;
  Vec3 gyro_dps;
};

class Mpu6050 {
 public:
  enum class Result { Ok, Gap, Offline };
  bool begin();
  Result drain(void (*consume)(const ImuSample&));

 private:
  bool restartFifo();
  Result recover();
  uint32_t lastFrame_ = 0;
};
