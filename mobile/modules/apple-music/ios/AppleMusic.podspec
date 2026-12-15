require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'AppleMusic'
  s.version        = package['version']
  s.summary        = package['description']
  s.homepage       = 'https://github.com/Darrenk328/Adagio-Darren'
  s.license        = 'MIT'
  s.author         = 'Adagio'
  # MusicKit needs iOS 15+ (Adagio's minimum since 1.2). This MUST stay at or below
  # Adagio's actual deployment target (15.0, ios/Adagio.xcodeproj's
  # IPHONEOS_DEPLOYMENT_TARGET) the same way garmin-cadence's podspec
  # does — set higher than that and CocoaPods silently drops the whole
  # pod from the build ("doesn't support iOS platform", no hard error).
  # AppleMusicModule.swift guards the iOS 16-only MusicKit calls with
  # `#available(iOS 16.0, *)` itself.
  s.platforms      = { :ios => '15.0' }
  s.source         = { :git => 'https://github.com/Darrenk328/Adagio-Darren' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # MusicKit and StoreKit are system frameworks (no vendoring needed,
  # unlike Garmin's ConnectIQ.xcframework) — just link them.
  s.frameworks = 'MusicKit', 'StoreKit', 'AVFoundation'

  s.source_files = 'src/**/*.{h,m,swift}'
end
