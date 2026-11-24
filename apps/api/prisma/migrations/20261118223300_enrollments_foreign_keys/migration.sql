-- AddForeignKey
ALTER TABLE "child_services" ADD CONSTRAINT "child_services_coach_id_fkey" FOREIGN KEY ("coach_id") REFERENCES "coaches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_coach_id_fkey" FOREIGN KEY ("coach_id") REFERENCES "coaches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_tariff_id_fkey" FOREIGN KEY ("tariff_id") REFERENCES "tariffs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_discount_relative_child_id_fkey" FOREIGN KEY ("discount_relative_child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_sales" ADD CONSTRAINT "service_sales_previous_service_id_fkey" FOREIGN KEY ("previous_service_id") REFERENCES "child_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_transfers" ADD CONSTRAINT "service_transfers_from_condition_id_fkey" FOREIGN KEY ("from_condition_id") REFERENCES "child_service_conditions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_transfers" ADD CONSTRAINT "service_transfers_to_condition_id_fkey" FOREIGN KEY ("to_condition_id") REFERENCES "child_service_conditions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
