// mobile/src/screens/Stats/StatsScreen.tsx
import { MessageView } from "../../components/MessageView";
import { Dimensions, RefreshControl, ScrollView, Text, StyleSheet, View } from "react-native"
import { borderRadius, colors, globalStyles, size, spacing, typography } from "../../styles";
import LoadingScreen from "../Misc/LoadingScreen";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import StatusSummaryCard from "../../components/StatusSummaryCard";
import { IssueStatusArray } from "../../types/IssueStatusArray";
import { IssueCategoryArray } from "../../types/IssueCategoryArray";
import { Issue } from "@civickit/shared";
import CategoryPieChart from "../../components/CategoryPieChart";
import ModalDropdown from "../../components/ModalDropdown";
import { CaretDownIcon, RefreshIcon, RightArrowIcon } from "../../components/Icons";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "../../contexts/LocationContext";
import { issuesApi, orgsApi, queryKeys } from "../../api";
import { FlatList } from "react-native-gesture-handler";
import { GetNearbyIssueResponse } from "@civickit/shared/src/types/api";
import WrapperButton from "../../components/WrapperButton";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { StackNavigationProp } from "@react-navigation/stack";
import { StackParams } from "../../types/StackParams";
import { timeOptions } from "../../types/TimeOptions";
import Leaderboard from "../../components/Leaderboard";
import Header from "../../components/Header";
import { orgColors } from "../../components/filterHelpers";
import { radiusOptions as baseOptions } from "../../types/RadiusOptions";
import { isPointInPolygon } from "geolib";
import cityBounds from '../../../assets/shapes/stl_boundary_inverted.json'

type record = Record<string, number>;

export default function StatsScreen() {

    const [refreshing, setRefreshing] = useState(false);
    //seeded with the old hardcoded value so the first frame is no worse than
    //before; Header reports its real height on layout and corrects this
    const [headerOffset, setHeaderOffset] = useState(spacing.xxxl + spacing.xl)
    const [radius, setRadius] = useState("1 mile")
    const [time, setTime] = useState("All Time")
    const [statusNumbers, setStatusNumbers] = useState<record>({})
    const [categoryNumbers, setCategoryNumbers] = useState<record>({})
    const [filteredData, setFilteredData] = useState<GetNearbyIssueResponse[]>([])
    const queryClient = useQueryClient()
    const location = useLocation().location
    const navigation = useNavigation<StackNavigationProp<StackParams>>()
    const [availableOrgs, setAvailableOrgs] = useState<any[]>([])
    const cityName = "St. Louis"
    const cityRadius = 20 //approximate and overshooting
    const [radiusMiles, setRadiusMiles] = useState(Number.parseInt(radius, 10))
    const [radiusOptions, setRadiusOptions] = useState<any[]>([...baseOptions, cityName])
    const [polygonFilter, setPolygonFilter] = useState(false)

    const { data, isLoading, error, refetch } = useQuery({
        queryKey: queryKeys.issues.nearby({
            lat: location.latitude,
            lng: location.longitude,
            radiusMiles,
        }),
        queryFn: ({ signal }) =>
            issuesApi.getNearbyIssues({
                lat: location.latitude,
                lng: location.longitude,
                radiusMiles,
                signal,
            }),
        // Keep the current chart data on screen while a new radius loads.
        placeholderData: keepPreviousData,
    }, queryClient);

    const getAreaOrgs = async () => {
        try {
            let orgs = await orgsApi.getAllActiveOrgs(false)
            const orgNames = orgs.map((org) => {
                return org.name
            })
            setAvailableOrgs(orgs)
            setRadiusOptions([...baseOptions, cityName, ...orgNames])
        } catch (err) {
            console.error('Failed to fetch active orgs:', err)
        }
    }

    useEffect(() => {
        void getAreaOrgs()
    }, [])

    useFocusEffect(
        useCallback(() => {
            void refetch()
            void getAreaOrgs()

        }, [])
    )

    const stlPoints = useMemo(
        () => cityBounds.features[0].geometry.coordinates[0][1].map((point: any) => ({ latitude: point[1], longitude: point[0] })),
        []
    )

    useEffect(() => {
        if (data != undefined) {

            //filter by date
            //currently limited to issues reported in the time frame
            //once functionality to update status is implemented, can expand to include isseus with updates
            let filteredData = []

            const today = new Date()

            if (time == "1 Week") {
                today.setUTCHours(0, 0, 0, 0)
                filteredData = (data.issues.filter((issue: Issue) => {
                    const other = new Date(issue.createdAt)
                    other.setUTCHours(0, 0, 0, 0)
                    if ((today.getTime() - other.getTime()) / 1000 / 60 / 60 / 24 <= 7) {
                        return true
                    }
                    return false
                }))
            } else if (time == "1 Month") {

                filteredData = (data.issues.filter((issue: Issue) => {
                    const other = new Date(issue.createdAt)

                    let lastMonth = (today.getUTCMonth() - 1) % 13

                    if (
                        (other.getUTCMonth() == today.getUTCMonth() && other.getUTCDate() <= today.getUTCDate()) ||
                        (other.getUTCMonth() == lastMonth && other.getUTCDate() >= today.getUTCDate())
                    ) {

                        return true
                    }
                    return false
                }))
            } else if (time == "1 Year") {

                filteredData = (data.issues.filter((issue: Issue) => {
                    const other = new Date(issue.createdAt)

                    let lastYear = (today.getUTCFullYear() - 1)

                    if (
                        (other.getUTCFullYear() == today.getUTCFullYear() && other.getUTCMonth() <= today.getUTCMonth()) ||
                        (other.getUTCFullYear() == lastYear && other.getUTCMonth() >= today.getUTCMonth())
                    ) {

                        return true
                    }
                    return false
                }))
            } else {
                filteredData = data.issues
            }

            if (polygonFilter) {
                let org = availableOrgs.find((o) => o.name == radius)
                if (org) {
                    filteredData = filteredData.filter((issue) => {
                        return isPointInPolygon({ latitude: issue.latitude, longitude: issue.longitude },
                            toCoords(org.geofence)
                        )
                    })
                } else if (radius == cityName) {
                    filteredData = filteredData.filter((issue) => {
                        return isPointInPolygon({ latitude: issue.latitude, longitude: issue.longitude },
                            stlPoints
                        )
                    })
                }
            }

            //create records
            const newStatusNumbers: record = {}
            const newCategoryNumbers: record = {}

            IssueStatusArray.map((status) =>
                newStatusNumbers[status.toUpperCase().replace(" ", "_")] = 0
            )
            IssueCategoryArray.map((status) => newCategoryNumbers[status.toUpperCase().replace(" ", "_")] = 0)


            filteredData.map((issue: Issue) => {
                newStatusNumbers[issue.status] += 1
                newCategoryNumbers[issue.category] += 1
            })

            filteredData = filteredData.sort((a: GetNearbyIssueResponse, b: GetNearbyIssueResponse) => {
                if (a.upvoteCount > b.upvoteCount) {
                    return -1
                } else if (a.upvoteCount < b.upvoteCount) {
                    return 1
                }
                return 0
            })


            setStatusNumbers(newStatusNumbers)
            setCategoryNumbers(newCategoryNumbers)
            setFilteredData(filteredData)
        }

    }, [data, time, radius])



    //check if still loading
    if (isLoading) {
        return (
            <LoadingScreen />
        )
    }

    //check if error has been thrown
    if (error != null) {
        return (
            <MessageView enableRefresh={true}
                onRefresh={refetch}
                refreshing={refreshing}>
                {String(error)}
            </MessageView>
        )
    }

    //filter by radius (refetch with new radius)
    const handleRadiusChange = (newRadius: any) => {
        setRadius(newRadius)
        if (!Number.isNaN(Number.parseInt(newRadius, 10))) {
            setRadiusMiles(Number.parseInt(newRadius, 10))
            setPolygonFilter(false)
        } else {
            setRadiusMiles(cityRadius)
            setPolygonFilter(true)
        }
        setStatusNumbers({})
        setCategoryNumbers({})
        refetch()
    }

    const toCoords = (gj: any) => {
        const c = gj.rows[0].st_asgeojson.coordinates[0][0].map((point: any) => ({ latitude: point[1], longitude: point[0] }))
        return c
    }

    return (
        <View
            style={{ ...globalStyles.container, padding: 0 }}>
            <ScrollView
                contentContainerStyle={{ paddingBottom: spacing.xxxl + spacing.xxl }}
                style={{ paddingTop: headerOffset + spacing.md }}
                refreshControl={<RefreshControl
                    refreshing={refreshing}
                    onRefresh={() => { refetch() }} />}
            >


                {filteredData.length > 0 ?
                    <View>
                        <Text style={{ ...styles.heading }}>
                            Most Endorsed
                        </Text>


                        <View style={{ ...styles.leaderboardContainer }}>
                            <Leaderboard issues={filteredData} />
                        </View>

                        <WrapperButton style={{
                            ...styles.modalButton,
                            flexDirection: "row",
                            columnGap: spacing.xs,
                            padding: spacing.md,
                            marginHorizontal: spacing.sm,
                            paddingVertical: spacing.sm
                        }}
                            onPress={() => {
                                navigation.navigate("Leaderboard", {
                                    issues: filteredData, endorsementsOption: true,
                                    dateReportedOption: true, dateUpdatedOption: true, distanceOption: true,
                                })
                            }}
                        >
                            <Text style={{ fontSize: typography.sizeLg, ...styles.buttonText }}>More</Text>
                            <RightArrowIcon
                                color={colors.textSecondary}
                                size={typography.sizeXl}
                            />
                        </WrapperButton>

                        <View style={{
                            ...styles.sectionContainer,
                            backgroundColor: colors.background
                        }}>
                            <CategoryPieChart categoryNumbers={categoryNumbers} />
                        </View>


                        <View style={{ ...styles.sectionContainer }}>
                            <StatusSummaryCard statusNumbers={statusNumbers} />
                        </View>
                    </View>
                    :
                    <MessageView>
                        No Issues
                    </MessageView>
                }



            </ScrollView>
            <Header
                title="Statistics in Your Area"
                canGoBack={false}
                setOffset={(i: any) => setHeaderOffset(i)}
                style={styles.header}>
                <View style={styles.buttonRow}>

                    <View style={styles.buttonSection}>
                        <Text style={styles.headerText}>Within</Text>
                        <ModalDropdown
                            data={radiusOptions}
                            onDataSelect={handleRadiusChange}
                            defaultText={radius}
                            buttonStyle={styles.modalButton}
                            labelSuffix={<CaretDownIcon />} />
                    </View>

                    <View style={styles.buttonSection}>
                        {time != "All Time" && <Text style={styles.headerText}>In the last</Text>}
                        <ModalDropdown
                            data={timeOptions}
                            onDataSelect={setTime}
                            defaultText={time}
                            labelSuffix={<CaretDownIcon />}
                            buttonStyle={styles.modalButton} />
                    </View>
                </View>
            </Header>
        </View>
    )
}

const styles = StyleSheet.create({
    heading: {
        color: colors.textPrimary,
        fontSize: typography.sizeLg,
        fontWeight: typography.weightBold,
        marginLeft: spacing.md
    },
    header: {
        flexDirection: "column",
        alignItems: "flex-start",
        alignContent: 'flex-start',
        rowGap: spacing.xs,
        paddingTop: spacing.md,
    },
    leaderboardContainer: {
        margin: spacing.sm,
    },
    sectionContainer: {
        backgroundColor: colors.backgroundSecondary,
        borderRadius: borderRadius.lg,
        margin: spacing.sm,
        padding: spacing.sm,
        justifyContent: "center",
        alignItems: "center",
        alignContent: "center",
    },
    buttonRow: {
        flexDirection: "row",
        width: "100%",
        justifyContent: "space-between",
        marginHorizontal: spacing.sm
    },
    buttonSection: {
        flexDirection: "row",
        columnGap: spacing.sm,
        justifyContent: "center",
        alignItems: "center",
    },
    buttonText: {
        color: colors.textSecondary
    },
    headerText: {
        fontSize: typography.sizeMd,
        fontWeight: typography.weightMedium,
        color: colors.textPrimary
    },
    modalButton: {
        backgroundColor: colors.backgroundSecondary,
        color: colors.textPrimary,
        borderRadius: borderRadius.lg,
        paddingVertical: spacing.sm,
        paddingHorizontal: spacing.md,
        borderColor: colors.backgroundSecondary
    }
})