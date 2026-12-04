#pragma once
#include "vec3.h"

class Madgwick {
 public:
  void reset(const Vec3& gravity);
  void update(const Vec3& gyroRad, const Vec3& accel, float beta, float dt);
  Vec3 up() const;

 private:
  float w_ = 1, x_ = 0, y_ = 0, z_ = 0;  // sensor to world
};
