import React, { useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import MapView, { Circle, Polyline } from 'react-native-maps';
import { colors, fixed } from '../theme/colors';
import type { RoutePoint } from '../workout/useRunTracking';

const EDGE_PADDING = { top: 28, right: 28, bottom: 28, left: 28 };

/**
 * Static map of a run's GPS route (Apple Maps; no API key). Not
 * interactive: it's a picture of where you ran, and leaving it scrollable
 * inside the summary's ScrollView would fight the page scroll.
 */
export default function RouteMap({ route }: { route: RoutePoint[] }) {
  const mapRef = useRef<MapView>(null);
  const coordinates = useMemo(
    () => route.map(([latitude, longitude]) => ({ latitude, longitude })),
    [route],
  );

  if (coordinates.length < 2) return null;
  const start = coordinates[0];
  const end = coordinates[coordinates.length - 1];

  return (
    // The map is a picture to VoiceOver: one labelled item, not a pile of map controls.
    <View style={styles.wrap} accessible accessibilityRole="image" accessibilityLabel="Map of your route. Distance and pace are listed below.">
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        // Rough initial region so the first frame isn't the whole world;
        // onMapReady then fits the route exactly.
        initialRegion={{ latitude: start.latitude, longitude: start.longitude, latitudeDelta: 0.02, longitudeDelta: 0.02 }}
        onMapReady={() => mapRef.current?.fitToCoordinates(coordinates, { edgePadding: EDGE_PADDING, animated: false })}
        scrollEnabled={false}
        zoomEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
        showsPointsOfInterest={false}
      >
        <Polyline coordinates={coordinates} strokeColor={fixed.pulseGreen} strokeWidth={5} lineCap="round" lineJoin="round" />
        <Circle center={start} radius={8} fillColor="#3CB371" strokeColor="#FFFFFF" strokeWidth={2} />
        <Circle center={end} radius={8} fillColor="#D64545" strokeColor="#FFFFFF" strokeWidth={2} />
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    height: 200,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.border,
  },
});
