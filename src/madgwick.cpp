#include "madgwick.h"

void Madgwick::reset(const Vec3& gravity) {
  const float halfRoll = 0.5f * atan2f(gravity.y, gravity.z);
  const float halfPitch = 0.5f * atan2f(-gravity.x, hypotf(gravity.y, gravity.z));
  const float cr = cosf(halfRoll), sr = sinf(halfRoll);
  const float cp = cosf(halfPitch), sp = sinf(halfPitch);
  w_ = cr * cp;
  x_ = sr * cp;
  y_ = cr * sp;
  z_ = -sr * sp;
}

void Madgwick::update(const Vec3& g, const Vec3& accel, float beta, float dt) {
  // Six-axis Madgwick update, matching Ash's algorithms/fusion/madgwick.ts.
  const float w = w_, x = x_, y = y_, z = z_;
  float dw = 0.5f * (-x * g.x - y * g.y - z * g.z);
  float dx = 0.5f * (w * g.x + y * g.z - z * g.y);
  float dy = 0.5f * (w * g.y - x * g.z + z * g.x);
  float dz = 0.5f * (w * g.z + x * g.y - y * g.x);

  const float accelNorm = norm(accel);
  if (beta > 0 && accelNorm > 1e-9f) {
    const Vec3 a = accel * (1.0f / accelNorm);
    const float ww = w * w, xx = x * x, yy = y * y, zz = z * z;
    const float sw = 4 * w * (xx + yy) + 2 * (y * a.x - x * a.y);
    const float sx = 4 * x * (zz + ww - 1 + 2 * (xx + yy) + a.z) - 2 * (z * a.x + w * a.y);
    const float sy = 4 * y * (ww + zz - 1 + 2 * (xx + yy) + a.z) + 2 * (w * a.x - z * a.y);
    const float sz = 4 * z * (xx + yy) - 2 * (x * a.x + y * a.y);
    const float gradientNorm = sqrtf(sw * sw + sx * sx + sy * sy + sz * sz);
    if (gradientNorm > 1e-12f) {
      const float k = beta / gradientNorm;
      dw -= k * sw;
      dx -= k * sx;
      dy -= k * sy;
      dz -= k * sz;
    }
  }

  w_ += dw * dt;
  x_ += dx * dt;
  y_ += dy * dt;
  z_ += dz * dt;
  const float invNorm = 1.0f / sqrtf(w_ * w_ + x_ * x_ + y_ * y_ + z_ * z_);
  w_ *= invNorm;
  x_ *= invNorm;
  y_ *= invNorm;
  z_ *= invNorm;
}

Vec3 Madgwick::up() const {
  // World +Z expressed in sensor coordinates.
  return Vec3(2 * (x_ * z_ - w_ * y_), 2 * (y_ * z_ + w_ * x_), 1 - 2 * (x_ * x_ + y_ * y_));
}
