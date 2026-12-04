// vec3.h — tiny vector math used by the motion pipeline.
#pragma once
#include <math.h>

struct Vec3 {
  float x = 0, y = 0, z = 0;
  Vec3() {}
  Vec3(float x_, float y_, float z_) : x(x_), y(y_), z(z_) {}
};

inline Vec3 operator+(const Vec3& a, const Vec3& b) { return Vec3(a.x + b.x, a.y + b.y, a.z + b.z); }
inline Vec3 operator-(const Vec3& a, const Vec3& b) { return Vec3(a.x - b.x, a.y - b.y, a.z - b.z); }
inline Vec3 operator*(const Vec3& a, float s) { return Vec3(a.x * s, a.y * s, a.z * s); }
inline float dot(const Vec3& a, const Vec3& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline Vec3 cross(const Vec3& a, const Vec3& b) {
  return Vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
}
inline float norm(const Vec3& a) { return sqrtf(dot(a, a)); }
inline Vec3 normalized(const Vec3& a, const Vec3& fallback = Vec3(0, 0, 1)) {
  float n = norm(a);
  return n > 1e-6f ? a * (1.0f / n) : fallback;
}

struct Vec2 {
  float x = 0, y = 0;
  Vec2() {}
  Vec2(float x_, float y_) : x(x_), y(y_) {}
};

inline Vec2 operator+(const Vec2& a, const Vec2& b) { return Vec2(a.x + b.x, a.y + b.y); }
inline Vec2 operator-(const Vec2& a, const Vec2& b) { return Vec2(a.x - b.x, a.y - b.y); }
inline Vec2 operator*(const Vec2& a, float s) { return Vec2(a.x * s, a.y * s); }
inline float dot(const Vec2& a, const Vec2& b) { return a.x * b.x + a.y * b.y; }
inline float norm(const Vec2& a) { return sqrtf(dot(a, a)); }

inline float clampf(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }

constexpr float DEG2RAD = 0.01745329252f;
constexpr float GRAVITY_MS2 = 9.80665f;
