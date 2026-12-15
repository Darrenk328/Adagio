require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'PulseFeedback'
  s.version        = package['version']
  s.summary        = package['description']
  s.homepage       = 'https://github.com/Darrenk328/Adagio-Darren'
  s.license        = 'MIT'
  s.author         = 'Adagio'
  # Must not exceed Adagio's deployment target (13.4) or CocoaPods silently
  # drops the pod — see GarminCadence.podspec.
  s.platforms      = { :ios => '13.4' }
  s.source         = { :git => 'https://github.com/Darrenk328/Adagio-Darren' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'CoreHaptics', 'UserNotifications', 'AudioToolbox', 'MediaAccessibility'
  s.source_files = 'src/**/*.{h,m,swift}'
end
