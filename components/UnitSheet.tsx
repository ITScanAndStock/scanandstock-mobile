import { Pressable, StyleSheet, Text } from "react-native";

import { colors } from "../constants/colors";
import { UnitChoice } from "../model/Stock";
import { plural } from "../services/Plural";
import SheetFrame, { SheetCancelButton } from "./SheetFrame";

type UnitSheetProps = {
  designation: string;
  unit: number;
  onChoose: (choice: UnitChoice) => void;
  onCancel: () => void;
};

export default function UnitSheet({ designation, unit, onChoose, onCancel }: UnitSheetProps) {
  return (
    <SheetFrame accessibilityLabel="Ajouter une boîte ou une unité">
      <Text style={styles.title} numberOfLines={2} accessibilityRole="header">
        {designation}
      </Text>
      <Pressable
        style={styles.choice}
        onPress={() => onChoose("box")}
        accessible={true}
        accessibilityRole="button"
      >
        <Text style={styles.choiceText}>Une boîte entière ({plural(unit, "unité")})</Text>
      </Pressable>
      <Pressable
        style={styles.choice}
        onPress={() => onChoose("unit")}
        accessible={true}
        accessibilityRole="button"
      >
        <Text style={styles.choiceText}>Une seule unité</Text>
      </Pressable>
      <SheetCancelButton onCancel={onCancel} />
    </SheetFrame>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.DARK,
    fontSize: 18,
    fontFamily: "SemiBold",
  },
  choice: {
    height: 52,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
    backgroundColor: colors.GREEN_DARK,
  },
  choiceText: {
    color: colors.WHITE,
    fontSize: 15,
    fontFamily: "SemiBold",
  },
});
