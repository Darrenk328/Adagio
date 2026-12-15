require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'AdagioCore'
  s.version        = package['version']
  s.summary        = package['description']
  s.homepage       = 'https://github.com/Darrenk328/Adagio-Darren'
  s.license        = 'MIT'
  s.author         = 'Adagio'
  # Must not exceed Adagio's deployment target (15.0) or CocoaPods silently
  # drops the pod — see GarminCadence.podspec.
  s.platforms      = { :ios => '15.0' }
  s.source         = { :git => 'https://github.com/Darrenk328/Adagio-Darren' }
  s.static_framework = true

  # Pure Swift, Foundation only: no UIKit, no Expo. That is what lets the
  # same files run under `swift test` on a Mac (see Package.swift) and be
  # copied into the Watch app (scripts/sync-core-to-watch.sh).
  # Tests/ and Package.swift are deliberately NOT part of the pod.
  s.source_files = 'src/**/*.swift'
end
