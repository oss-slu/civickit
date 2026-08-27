// mobile/src/screens/Landing/MapViewScreen.tsx
import { useNavigation } from '@react-navigation/native';
import { StackNavigationProp } from '@react-navigation/stack';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, View, Animated, useAnimatedValue } from 'react-native';
import { Marker, PROVIDER_DEFAULT, PROVIDER_GOOGLE, Polygon } from 'react-native-maps';
import { StackParams } from '../../types/StackParams';
import { useLocation } from '../../contexts/LocationContext';
import Pin from '../../components/Pin';
import { colors, palette, size } from '../../styles';
import MapView from "react-native-maps"
import BottomSheet, { BottomSheetBackdrop } from '@gorhom/bottom-sheet';
import IssueListScreen from './IssueListScreen';
import CalloutPopup from '../../components/CalloutPopup';
import Cluster from '../../components/Cluster';
import { getDistance, isPointInPolygon } from 'geolib';
import CalloutListPopup from '../../components/CalloutListPopup';
import { GetNearbyIssueResponse } from '@civickit/shared';
import cityBounds from '../../../assets/shapes/stl_boundary_inverted.json'
import { useAuth } from '../../contexts/AuthContext';
import { orgsApi } from '../../api';
// import Geojson from 'react-native-geojson';

interface IssueCluster {
    issues: GetNearbyIssueResponse[]
    latitude: number,
    longitude: number
}

//a marker on the map is either a lone issue or a cluster standing in for several
type MapElement = GetNearbyIssueResponse | IssueCluster

//only a cluster carries a member list, which is what every call site branches on
function isCluster(element: MapElement): element is IssueCluster {
    return (element as IssueCluster).issues != undefined
}

export default function MapViewScreen({ ref, issues, refetch, visibleOrgs }: any) {
    const navigation = useNavigation<StackNavigationProp<StackParams>>();
    const bottomSheetRef = useRef<BottomSheet>(null);
    const snapPoints = [36, "30%", "80%"]
    const [bottomSheetInd, setBottomSheetInd] = useState<number>(0);
    const [currentElement, setCurrentElement] = useState<MapElement | undefined>(undefined)
    const fadeAnim = useAnimatedValue(0);
    const posAnim = useAnimatedValue(0);
    const [paddingBottom, setPaddingBottom] = useState("110%")
    const { setInBounds } = useLocation()
    const { role, organization } = useAuth()
    const [visiblePolygons, setVisiblePolygons] = useState<any[]>([])
    //initial value matches the initialRegion delta (0.05) with the same
    //zoom factor used in onRegionChange, so the first render clusters the
    //same way as every render after the map settles
    const [pinTolerance, setPinTolerance] = useState(0.05 * 111 * 1000 * 0.05)
    const currentRegion = useRef<any>(null)

    //get contexts from above layer(s)
    const location = useLocation().location
    const onMarkerPress = (element: MapElement) => {

        //large clusters zoom the map in instead of rendering a huge callout (#174)
        if (isCluster(element) && element.issues.length > 10) {
            ref?.current?.animateToRegion({
                latitude: element.latitude,
                longitude: element.longitude,
                latitudeDelta: (currentRegion.current?.latitudeDelta ?? 0.05) / 3,
                longitudeDelta: (currentRegion.current?.longitudeDelta ?? 0.05) / 3,
            }, 300)
            return
        }
        setCurrentElement(element)
        openCallout()
    }

    const openCallout = () => {
        Animated.timing(fadeAnim, {
            toValue: 1,
            duration: 200,
            useNativeDriver: true,
        }).start(({ finished }) => {
        })
    }
    const closeCallout = (callback?: any) => {
        Animated.timing(fadeAnim, {
            toValue: 0,
            duration: 200,
            useNativeDriver: true,
        }).start(({ finished }) => {
            if (callback != undefined) {
                callback()
            }
        });
    };
    const moveCallout = (toIndex: number, toPosition: number) => {
        if (toIndex != 2) {
            setPaddingBottom("110%")
            Animated.timing(posAnim, {
                toValue: toPosition - 132,
                duration: 200,
                useNativeDriver: true,
            }).start(({ finished }) => {
            })
        } else {
            setPaddingBottom("10%")
        }

    }


    if (currentElement != undefined && bottomSheetInd == 2) {
        closeCallout()
    } else if (currentElement != undefined && bottomSheetInd < 2) {
        openCallout()
    }

    useEffect(() => {
        getVisiblePolygons()
    }, [visibleOrgs])

    const getVisiblePolygons = () => {
        setVisiblePolygons(visibleOrgs.map((p: any) => {
            return (
                <Polygon
                    key={p.id}
                    coordinates={toCoords(p.geofence)}
                    strokeColor={p.color}
                    strokeWidth={1}
                    fillColor={`rgba(${parseInt(p.color.slice(1, 3), 16)},
                                    ${parseInt(p.color.slice(3, 5), 16)},
                                    ${parseInt(p.color.slice(5), 16)}, 0.25 )`}
                />
            )
        }))

    }

    const toCoords = (gj: any) => {
        const c = gj.rows[0].st_asgeojson.coordinates[0][0].map((point: any) => ({ latitude: point[1], longitude: point[0] }))
        return c
    }


    // clusters
    // greedy pass: each unclaimed issue seeds a cluster and absorbs every
    // remaining issue within pinTolerance of it. Distances are always
    // measured from the seed pin (not a moving center), so results are
    // deterministic and every issue lands in exactly one marker.
    const createClusters = (): MapElement[] => {
        if (issues == undefined) return []
        const remaining: GetNearbyIssueResponse[] = [...issues]
        const viewList: MapElement[] = []

        while (remaining.length > 0) {
            //the loop condition guarantees an element
            const seed = remaining.shift()!
            const members: GetNearbyIssueResponse[] = [seed]

            for (let k = remaining.length - 1; k >= 0; k--) {
                const distance = getDistance(
                    { latitude: seed.latitude, longitude: seed.longitude },
                    { latitude: remaining[k].latitude, longitude: remaining[k].longitude }
                )
                if (distance < pinTolerance) {
                    members.push(remaining[k])
                    remaining.splice(k, 1)
                }
            }

            if (members.length == 1) {
                viewList.push(seed)
            } else {
                //anchor the cluster at its seed pin rather than the member
                //centroid: seeds are always >= pinTolerance apart, so no two
                //markers can render fully on top of each other
                const cluster: IssueCluster = {
                    issues: members,
                    latitude: seed.latitude,
                    longitude: seed.longitude
                }
                viewList.push(cluster)
            }
        }

        return viewList
    }

    const markerList = useMemo(() => {
        return createClusters().map((entry: MapElement) => {
            if (isCluster(entry)) {
                //key by the seed (issues[0], where the marker is anchored) so
                //a marker keeps its native view across zoom changes instead of
                //remounting — rapid unmount/mount can drop markers on iOS
                return <Marker
                    key={entry.issues[0].id}
                    coordinate={{ latitude: entry.latitude, longitude: entry.longitude }}
                    style={{}}
                    onPress={() => { onMarkerPress(entry) }}
                >
                    <Cluster issues={entry.issues} />
                </Marker>
            } else {
                return <Marker
                    key={entry.id}
                    coordinate={{ latitude: entry.latitude, longitude: entry.longitude }}
                    style={{}}
                    onPress={() => { onMarkerPress(entry) }}
                >
                    <Pin issue={entry} />
                </Marker>
            }
        })
    }, [issues, pinTolerance])

    const onRegionChange = (Region: any) => {
        currentRegion.current = Region
        const newTolerance = Region.latitudeDelta * 111 * 1000 * 0.05
        if (newTolerance != pinTolerance) {
            setPinTolerance(newTolerance)
        }
    }


    const checkUserLocation = (coordinate: any) => {
        setInBounds(isPointInPolygon(coordinate, stlPoints))
    }

    //cityBounds is a static import, so these never change — build them once.
    //rebuilding them per render hands Polygon new arrays every time, which
    //rebuilds the native path and can drop the overlay on iOS
    const stlPoints = useMemo(
        () => cityBounds.features[0].geometry.coordinates[0][1].map((point: any) => ({ latitude: point[1], longitude: point[0] })),
        []
    )

    const worldPoints = useMemo(
        () => cityBounds.features[0].geometry.coordinates[0][0].map((point: any) => ({ latitude: point[1], longitude: point[0] })),
        []
    )

    //wrap the hole once too — an inline [stlPoints] literal is a new array on
    //every render, which rebuilds the native path and can drop the overlay
    const boundaryHoles = useMemo(() => [stlPoints], [stlPoints])

    return (
        <View style={{ flex: 1 }}>
            <MapView
                // provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
                provider={PROVIDER_DEFAULT}
                ref={ref}
                showsUserLocation={true}
                showsMyLocationButton={false}
                followsUserLocation={false}
                style={{ flex: 1 }}
                pitchEnabled={false}
                toolbarEnabled={false}
                onRegionChangeComplete={(Region) => onRegionChange(Region)}
                onUserLocationChange={(e) => { checkUserLocation(e.nativeEvent.coordinate) }}
                initialRegion={location ? {
                    latitude: location.latitude,
                    longitude: location.longitude,
                    latitudeDelta: 0.05,
                    longitudeDelta: 0.05,
                } : undefined}
            >
                {markerList}
                {visiblePolygons}
                <Polygon
                    key="org-geofence"
                    coordinates={stlPoints}
                    strokeColor={'black'}
                    strokeWidth={1}
                    fillColor='rgba(0,0,0,0)'
                />
                {(role == 'ORG_ADMIN' || role == 'ORG_MEMBER') && geofence &&
                    <Polygon
                        key="org-geodence"
                        coordinates={geofence}
                        strokeColor={'black'}
                        strokeWidth={1}
                        fillColor='rgba(0,0,0,0)'
                    />
                }
                <Polygon
                    key="stl-shading"
                    coordinates={worldPoints}
                    holes={boundaryHoles}
                    strokeWidth={0}
                    fillColor='rgba(0,0,0,0.25)'
                />
            </MapView>

            <Animated.View
                style={[{
                    opacity: fadeAnim,
                    width: "100%",
                    transform: [{
                        translateY: posAnim
                    }],
                    position: "absolute",

                },
                currentElement != undefined ? { display: undefined } : { display: "none" }]}
            >
                {currentElement != undefined && isCluster(currentElement) ?
                    <CalloutListPopup
                        cluster={currentElement}
                        onClosePress={() => {
                            closeCallout(() => {
                                setCurrentElement(undefined)
                            })
                        }}
                    /> : <CalloutPopup
                        issue={currentElement}
                        onClosePress={() => {
                            closeCallout(() => {
                                setCurrentElement(undefined)
                            })
                        }}
                    />
                }

            </Animated.View>

            <BottomSheet
                ref={bottomSheetRef}
                snapPoints={snapPoints}
                enableDynamicSizing={false}
                enableContentPanningGesture={false}
                handleStyle={{
                    backgroundColor: colors.background,
                    height: size.xl,
                    justifyContent: "center",
                }}
                backgroundStyle={{
                    backgroundColor: colors.background
                }}
                handleIndicatorStyle={{
                    backgroundColor: palette.ckDarkGray,
                    width: size.xxxl
                }}
                backdropComponent={(props: any) => (
                    <BottomSheetBackdrop
                        {...props}
                        disappearsOnIndex={1}
                        appearsOnIndex={2}
                        enableTouchThrough={true}
                        pressBehavior={"collapse"}
                    />
                )}
                overDragResistanceFactor={0.5}
                enableOverDrag={false}
                onChange={(index: number) => {
                    setBottomSheetInd(index)
                }}
                onAnimate={(fromIndex, toIndex, fromPosition, toPosition) => {
                    moveCallout(toIndex, toPosition)
                }}
            >
                <IssueListScreen
                    issues={issues}
                    refetch={refetch}
                    style={{ paddingBottom: paddingBottom }}
                />
            </BottomSheet>



        </View>
    );
};